"""Conversations: the chats in the sidebar. Each one's messages and the rest of its state are kept
by the chat graph's checkpointer, with the conversation's id as the thread id.

A conversation is a row in our table and saved state in the checkpointer's tables, written through
different connections, so the two can't be changed in one transaction. Rows go first: a failure
then leaves only saved state that no conversation shows, which the next cleanup deletes, never a
listed chat whose messages are gone.
"""

import logging
from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.types import Command, StateSnapshot
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.graph import ChatGraph
from app.chat.history import HistoryMessage, chat_history
from app.chat.prompts import RUN_FAILED_ERROR, TOO_LONG_ERROR, UNRUN_CALL_RESULT
from app.chat.state import ChatContext, ChatState
from app.chat.streaming import ChatEvent, ClarificationEvent, ErrorEvent, stream_events
from app.config import Settings
from app.db.limits import fits_integer
from app.db.models import Conversation, Game
from app.errors import NotFoundError, RuleViolationError
from app.llm.base import ContextTooLongError

logger = logging.getLogger(__name__)


class ConversationNotFoundError(NotFoundError):
    """Raised when no conversation has the requested id."""


class InvalidScopeError(RuleViolationError):
    """Raised when a conversation's game and expansions can't be set as asked."""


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


async def list_conversations(session: AsyncSession) -> Sequence[Conversation]:
    """Return the conversations, the most recently used first."""
    statement = select(Conversation).order_by(
        Conversation.updated_at.desc(), Conversation.id.desc()
    )
    return (await session.scalars(statement)).all()


async def get_conversation(session: AsyncSession, conversation_id: int) -> Conversation:
    """Return the conversation with this id, or raise ConversationNotFoundError."""
    conversation = (
        await session.get(Conversation, conversation_id) if fits_integer(conversation_id) else None
    )
    if conversation is None:
        raise ConversationNotFoundError(f"conversation {conversation_id} does not exist")
    return conversation


def _waiting(state: StateSnapshot) -> ClarificationEvent | None:
    if not state.interrupts:
        return None
    return ClarificationEvent(**state.interrupts[0].value)


async def waiting_question(graph: ChatGraph, conversation_id: int) -> ClarificationEvent | None:
    """The question the conversation's last run stopped on, while it's unanswered."""
    return _waiting(await graph.aget_state(thread_config(conversation_id)))


@dataclass(frozen=True)
class SavedChat:
    """What a conversation shows when it's opened again."""

    messages: list[HistoryMessage]
    question: ClarificationEvent | None  # the one it waits on, with its options
    game_id: int | None
    expansion_ids: list[int]


async def saved_chat(graph: ChatGraph, conversation_id: int) -> SavedChat:
    """The conversation's messages, the question it waits on and its game, from its saved state;
    a conversation with no message yet has none of them."""
    state = await graph.aget_state(thread_config(conversation_id))
    values = state.values
    return SavedChat(
        messages=chat_history(values.get("messages", [])),
        question=_waiting(state),
        game_id=values.get("game_id"),
        expansion_ids=values.get("expansion_ids", []),
    )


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
    an earlier delete left behind. A failure is only logged, so the next cleanup tries again.

    The threads are listed before the conversations are read: a conversation's row is committed
    before its thread is written, so a chat made in between, in another tab, has its row read
    too, and isn't taken for a leftover.
    """
    threads = {_thread_id(saved.config) async for saved in checkpointer.alist(None)}
    kept = {
        str(conversation_id) for conversation_id in await session.scalars(select(Conversation.id))
    }
    for thread_id in sorted(threads - kept):
        try:
            await checkpointer.adelete_thread(thread_id)
        except Exception:
            logger.exception(
                "could not delete the saved state of thread %s; the next cleanup tries again",
                thread_id,
            )


async def _check_scope(
    session: AsyncSession, game_id: int | None, expansion_ids: Sequence[int]
) -> None:
    """Raise InvalidScopeError unless the expansions are the game's own, and the game is a base
    game or an expansion whose base game isn't in the library, as the rules agent's searches
    need."""
    if game_id is None:
        if expansion_ids:
            raise InvalidScopeError("expansions need the game they belong to")
        return
    game = await session.get(Game, game_id)
    if game is None:
        raise InvalidScopeError(f"game {game_id} does not exist")
    if game.base_game_id is not None:
        raise InvalidScopeError(
            f"{game.name} is an expansion of game {game.base_game_id}: choose that game, with "
            f"{game.name} as an expansion"
        )
    found = set(
        await session.scalars(
            select(Game.id).where(Game.id.in_(expansion_ids), Game.base_game_id == game_id)
        )
    )
    if wrong := sorted(set(expansion_ids) - found):
        listed = ", ".join(str(expansion_id) for expansion_id in wrong)
        raise InvalidScopeError(f"games {listed} aren't expansions of {game.name}")


async def _write_scope(
    graph: ChatGraph, conversation_id: int, game_id: int | None, expansion_ids: Sequence[int]
) -> None:
    await graph.aupdate_state(
        thread_config(conversation_id),
        {"game_id": game_id, "expansion_ids": list(expansion_ids)},
    )


async def create_conversation(
    session: AsyncSession,
    graph: ChatGraph,
    settings: Settings,
    first_message: str,
    game_id: int | None = None,
    expansion_ids: Sequence[int] = (),
) -> Conversation:
    """A new conversation, titled from its first message; a game given is its scope from the
    start, so the rules agent doesn't ask which game.

    Only the `max_conversations` used most recently are kept: the others' rows are deleted and
    committed with the new one, then their saved state.
    """
    await _check_scope(session, game_id, expansion_ids)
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
    if game_id is not None:
        await _write_scope(graph, conversation.id, game_id, expansion_ids)
    return conversation


async def rename_conversation(
    session: AsyncSession, conversation: Conversation, title: str
) -> Conversation:
    """Give the conversation a new title. It isn't marked as used, so the sidebar's order and
    which conversation the cap deletes next stay the same."""
    renamed = (
        await session.execute(
            update(Conversation)
            .where(Conversation.id == conversation.id)
            # Set to itself, so the column's onupdate doesn't move it on.
            .values(title=title, updated_at=Conversation.updated_at)
            .returning(Conversation)
        )
    ).scalar_one()
    await session.commit()
    return renamed


async def delete_conversation(
    session: AsyncSession, graph: ChatGraph, conversation: Conversation
) -> None:
    """Delete the conversation's row, then its saved state with any an earlier delete left."""
    await session.delete(conversation)
    await session.commit()
    await _delete_orphan_threads(session, _checkpointer(graph))


async def set_scope(
    session: AsyncSession,
    graph: ChatGraph,
    conversation: Conversation,
    game_id: int | None,
    expansion_ids: Sequence[int],
) -> None:
    """Set the game the rules questions are about and its expansions in play; no game clears it.

    Refused while a question waits: the new state would no longer wait on it, leaving the
    agent's question without an answer, which OpenAI refuses in every later request.
    """
    if await waiting_question(graph, conversation.id) is not None:
        raise InvalidScopeError(
            "the conversation is waiting on a question: answer it before changing the game"
        )
    await _check_scope(session, game_id, expansion_ids)
    await _write_scope(graph, conversation.id, game_id, expansion_ids)


def _unrun_results(state: StateSnapshot) -> list[ToolMessage]:
    """A result for each tool call the last saved message makes, when a failed run never ran
    them (such as a search whose embedder couldn't load)."""
    messages = state.values.get("messages", [])
    if not messages or not isinstance(messages[-1], AIMessage):
        return []
    return [
        ToolMessage(UNRUN_CALL_RESULT, tool_call_id=str(call["id"]), name=call["name"])
        for call in messages[-1].tool_calls
    ]


async def send_message(
    session: AsyncSession,
    graph: ChatGraph,
    conversation: Conversation,
    text: str,
    context: ChatContext,
) -> AsyncIterator[ChatEvent]:
    """The events of the run the user's text starts: the answer to the question the
    conversation waits on, or else a new message.

    A new message comes after a result for any tool call a failed run left without one, since
    OpenAI refuses such a history. The conversation is marked as just used, so the cap keeps it.
    A failed run, or a failure before it starts, ends with an error event instead of done: the
    response has already started, so the stream is the only way left to tell the client.

    Once the run ends, only its latest checkpoint is kept: the graph reads no other, and each one
    holds the whole conversation again. A failure there is only logged, since the client already
    has its last event, and the next run tries again.
    """
    config = thread_config(conversation.id)
    try:
        state = await graph.aget_state(config)
        run: ChatState | Command[str]
        if _waiting(state) is not None:
            run = Command(resume=text)
        else:
            run = {"messages": [*_unrun_results(state), HumanMessage(text)]}
        conversation.updated_at = (
            await session.execute(
                update(Conversation)
                .where(Conversation.id == conversation.id)
                .values(updated_at=func.now())
                .returning(Conversation.updated_at)
            )
        ).scalar_one()
        await session.commit()
        async for event in stream_events(graph, run, config, context):
            yield event
    except ContextTooLongError:
        logger.warning("conversation %s no longer fits in the model's context", conversation.id)
        yield ErrorEvent(message=TOO_LONG_ERROR)
    except Exception:
        logger.exception("a run of conversation %s failed", conversation.id)
        yield ErrorEvent(message=RUN_FAILED_ERROR)
    try:
        await _checkpointer(graph).aprune([str(conversation.id)])
    except Exception:
        logger.exception(
            "could not prune the checkpoints of conversation %s; its next run tries again",
            conversation.id,
        )
