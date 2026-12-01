"""Conversations: the chats in the sidebar. Each one's messages and the rest of its state are kept
by the chat graph's checkpointer, with the conversation's id as the thread id.

A conversation is a row in our table and saved state in the checkpointer's tables, written through
different connections, so the two can't be changed in one transaction. Rows go first: a failure
then leaves only saved state that no conversation shows, which the next cleanup deletes, never a
listed chat whose messages are gone.
"""

import logging
from collections.abc import AsyncIterator

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.types import Command
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.graph import ChatGraph
from app.chat.state import ChatContext, ChatState
from app.chat.streaming import ChatEvent, ClarificationEvent, stream_events
from app.config import Settings
from app.db.models import Conversation
from app.errors import NotFoundError

logger = logging.getLogger(__name__)


class ConversationNotFoundError(NotFoundError):
    """Raised when no conversation has the requested id."""


def conversation_title(message: str, length: int) -> str:
    """The first message as a title: on one line, and cut at a word to at most `length`
    characters, ending with "…", when it's longer."""
    text = " ".join(message.split())
    if len(text) <= length:
        return text
    cut = text[: length - 1]
    # A word cut in half reads worse than one left out.
    if text[length - 1] != " " and " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.rstrip(" ,.;:") + "…"


def thread_config(conversation_id: int) -> RunnableConfig:
    """The graph's config for a conversation, whose id is the checkpointer's thread id."""
    return {"configurable": {"thread_id": str(conversation_id)}}


async def get_conversation(session: AsyncSession, conversation_id: int) -> Conversation:
    """Return the conversation with this id, or raise ConversationNotFoundError."""
    conversation = await session.get(Conversation, conversation_id)
    if conversation is None:
        raise ConversationNotFoundError(f"conversation {conversation_id} does not exist")
    return conversation


async def waiting_question(graph: ChatGraph, conversation_id: int) -> ClarificationEvent | None:
    """The question the conversation's last run stopped on, while it's unanswered."""
    state = await graph.aget_state(thread_config(conversation_id))
    if not state.interrupts:
        return None
    return ClarificationEvent(**state.interrupts[0].value)


def _checkpointer(graph: ChatGraph) -> BaseCheckpointSaver[str]:
    checkpointer = graph.checkpointer
    assert isinstance(checkpointer, BaseCheckpointSaver)  # the app and the CLI build it with one
    return checkpointer


def _thread_id(config: RunnableConfig) -> str:
    return str(config.get("configurable", {})["thread_id"])


async def _delete_orphan_threads(
    session: AsyncSession, checkpointer: BaseCheckpointSaver[str]
) -> None:
    """Delete the saved state of every thread with no conversation: those just deleted, and any
    an earlier delete left behind. A failure is only logged, so the next cleanup tries again."""
    kept = {
        str(conversation_id) for conversation_id in await session.scalars(select(Conversation.id))
    }
    threads = {_thread_id(saved.config) async for saved in checkpointer.alist(None)}
    for thread_id in sorted(threads - kept):
        try:
            await checkpointer.adelete_thread(thread_id)
        except Exception:
            logger.exception(
                "could not delete the saved state of thread %s; the next cleanup tries again",
                thread_id,
            )


async def create_conversation(
    session: AsyncSession, graph: ChatGraph, settings: Settings, first_message: str
) -> Conversation:
    """A new conversation, titled from its first message.

    Only the `max_conversations` used most recently are kept: the others' rows are deleted and
    committed with the new one, then their saved state.
    """
    title = conversation_title(first_message, settings.conversation_title_length)
    conversation = Conversation(title=title)
    session.add(conversation)
    await session.flush()
    stale = (
        select(Conversation.id)
        .order_by(Conversation.updated_at.desc(), Conversation.id.desc())
        .offset(settings.max_conversations)
    )
    await session.execute(delete(Conversation).where(Conversation.id.in_(stale)))
    await session.commit()
    await _delete_orphan_threads(session, _checkpointer(graph))
    return conversation


async def stream_conversation(
    session: AsyncSession,
    graph: ChatGraph,
    conversation: Conversation,
    run: ChatState | Command[str],
    context: ChatContext,
) -> AsyncIterator[ChatEvent]:
    """The events of one run of the conversation: a new message, or the answer to its waiting
    question.

    It's marked as just used, so the cap keeps it. Once the run ends, only its latest checkpoint
    is kept: the graph reads no other, and each one holds the whole conversation again.
    """
    conversation.updated_at = (
        await session.execute(
            update(Conversation)
            .where(Conversation.id == conversation.id)
            .values(updated_at=func.now())
            .returning(Conversation.updated_at)
        )
    ).scalar_one()
    await session.commit()
    async for event in stream_events(graph, run, thread_config(conversation.id), context):
        yield event
    await _checkpointer(graph).aprune([str(conversation.id)])
