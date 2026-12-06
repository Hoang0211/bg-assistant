from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, status
from fastapi.sse import EventSourceResponse

from app.api.deps import ChatContextDep, ChatGraphDep, SessionDep
from app.chat.streaming import ChatEvent
from app.config import get_settings
from app.db.models import Conversation
from app.schemas.chat import (
    ChatScope,
    ConversationCreate,
    ConversationDetail,
    ConversationRead,
    ConversationUpdate,
    MessageSend,
)
from app.services import conversations as conversations_service

router = APIRouter(tags=["chat"])


@router.get("/chat")
async def list_conversations(session: SessionDep) -> list[ConversationRead]:
    """Return the conversations, the most recently used first."""
    conversations = await conversations_service.list_conversations(session)

    return [ConversationRead.model_validate(conversation) for conversation in conversations]


@router.post("/chat", status_code=status.HTTP_201_CREATED)
async def create_conversation(
    data: ConversationCreate, session: SessionDep, graph: ChatGraphDep
) -> ConversationRead:
    """Start a conversation titled from its first message, about a game if one is given. Only
    the most recently used conversations are kept, so this may delete the least recently used."""
    conversation = await conversations_service.create_conversation(
        session, graph, get_settings(), data.message, data.game_id, data.expansion_ids
    )

    return ConversationRead.model_validate(conversation)


async def _conversation(conversation_id: int, session: SessionDep) -> Conversation:
    # A dependency, so a missing conversation is a 404 even for a stream, whose function only
    # starts once the response has.
    return await conversations_service.get_conversation(session, conversation_id)


ConversationDep = Annotated[Conversation, Depends(_conversation)]


@router.get("/chat/{conversation_id}")
async def get_conversation(
    conversation: ConversationDep, graph: ChatGraphDep
) -> ConversationDetail:
    """Return the conversation with its messages, its game and the question it waits on."""
    saved = await conversations_service.saved_chat(graph, conversation.id)

    return ConversationDetail(
        id=conversation.id,
        title=conversation.title,
        updated_at=conversation.updated_at,
        game_id=saved.game_id,
        expansion_ids=saved.expansion_ids,
        messages=saved.messages,
        question=saved.question,
    )


@router.patch("/chat/{conversation_id}")
async def rename_conversation(
    conversation: ConversationDep, data: ConversationUpdate, session: SessionDep
) -> ConversationRead:
    """Rename the conversation; it keeps its place in the list."""
    conversation = await conversations_service.rename_conversation(
        session, conversation, data.title
    )

    return ConversationRead.model_validate(conversation)


@router.delete("/chat/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation: ConversationDep, session: SessionDep, graph: ChatGraphDep
) -> None:
    """Delete the conversation and its messages."""
    await conversations_service.delete_conversation(session, graph, conversation)


@router.post("/chat/{conversation_id}/messages", response_class=EventSourceResponse)
async def send_message(
    conversation: ConversationDep,
    data: MessageSend,
    session: SessionDep,
    graph: ChatGraphDep,
    context: ChatContextDep,
) -> AsyncIterator[ChatEvent]:
    """Send a message, or the answer to the question the conversation waits on, and stream the
    reply as server-sent events, each a JSON event with a `type`. The stream ends with `done`, or
    `error` when the run failed; one that ends with neither was cut off."""
    events = conversations_service.send_message(session, graph, conversation, data.text, context)
    async for event in events:
        yield event


@router.patch("/chat/{conversation_id}/scope")
async def set_scope(
    conversation: ConversationDep, data: ChatScope, session: SessionDep, graph: ChatGraphDep
) -> ChatScope:
    """Set the game the conversation's rules questions are about, and its expansions in play; a
    null game clears it. Refused while the conversation waits on a question."""
    await conversations_service.set_scope(
        session, graph, conversation, data.game_id, data.expansion_ids
    )

    return data
