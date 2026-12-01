import logging
from datetime import UTC, datetime, timedelta

import pytest
from langchain_core.messages import HumanMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.graph import ChatGraph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import WEB_OPTIONS, WEB_QUESTION
from app.chat.state import ChatState
from app.chat.streaming import ClarificationEvent, DoneEvent
from app.config import get_settings
from app.db.models import Conversation
from app.llm.base import ChatReply, ToolCall, Usage
from app.llm.fake import FakeLLMProvider
from app.services.conversations import (
    ConversationNotFoundError,
    create_conversation,
    get_conversation,
    stream_conversation,
    thread_config,
    waiting_question,
)
from tests.helpers import chat_context, postgres_graph

SETTINGS = get_settings()
LONG_AGO = datetime(2026, 1, 1, tzinfo=UTC)
HI: ChatState = {"messages": [HumanMessage("Hi!")]}
ROBBER: ChatState = {"messages": [HumanMessage("Can the robber go on the desert?")]}


async def _add_used(db_session: AsyncSession, graph: ChatGraph, count: int) -> list[Conversation]:
    """`count` conversations with saved state, used in the reverse order they were made in, so
    the least recently used is the last one: the newest id, not the oldest."""
    conversations = [
        Conversation(title=f"Chat {index}", updated_at=LONG_AGO - timedelta(minutes=index))
        for index in range(count)
    ]
    db_session.add_all(conversations)
    await db_session.flush()
    for conversation in conversations:
        await graph.aupdate_state(
            thread_config(conversation.id), {"messages": [HumanMessage(conversation.title)]}
        )
    return conversations


async def _saved(graph: ChatGraph, config: RunnableConfig) -> bool:
    return bool((await graph.aget_state(config)).values)


def _checkpointer(graph: ChatGraph) -> BaseCheckpointSaver[str]:
    checkpointer = graph.checkpointer
    assert isinstance(checkpointer, BaseCheckpointSaver)
    return checkpointer


async def test_get_conversation_returns_it(db_session: AsyncSession) -> None:
    conversation = Conversation(title="Hi!")
    db_session.add(conversation)
    await db_session.flush()

    assert await get_conversation(db_session, conversation.id) is conversation


async def test_get_conversation_raises_for_a_missing_one(db_session: AsyncSession) -> None:
    with pytest.raises(ConversationNotFoundError):
        await get_conversation(db_session, 0)


async def test_waiting_question_returns_the_question_the_last_run_stopped_on(
    database_url: str,
) -> None:
    offer = ChatReply(
        "Not covered.",
        True,
        Usage(0, 0, 0, 0),
        [ToolCall("call_1", "offer_web_search", {"query": "catan robber desert"})],
    )
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), offer])
    async with postgres_graph(database_url) as graph:
        # An id no conversation has, and no other test uses: saved state isn't rolled back.
        await graph.ainvoke(ROBBER, thread_config(-1), context=chat_context(llm))

        question = await waiting_question(graph, -1)

    assert question == ClarificationEvent(
        question=WEB_QUESTION, options=WEB_OPTIONS, multiple=False
    )


async def test_waiting_question_returns_none_when_the_last_run_asked_nothing(
    database_url: str,
) -> None:
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello!"])
    async with postgres_graph(database_url) as graph:
        await graph.ainvoke(HI, thread_config(-2), context=chat_context(llm))

        assert await waiting_question(graph, -2) is None


async def test_create_conversation_saves_it_titled_from_its_first_message(
    db_session: AsyncSession, database_url: str
) -> None:
    async with postgres_graph(database_url) as graph:
        conversation = await create_conversation(
            db_session, graph, SETTINGS, "How do I set up Catan?"
        )

    saved = await db_session.scalar(select(Conversation).where(Conversation.id == conversation.id))
    assert saved is not None
    assert saved.title == "How do I set up Catan?"


async def test_create_conversation_deletes_the_least_recently_used_past_the_cap_with_its_state(
    db_session: AsyncSession, database_url: str
) -> None:
    async with postgres_graph(database_url) as graph:
        used = await _add_used(db_session, graph, SETTINGS.max_conversations)

        new = await create_conversation(db_session, graph, SETTINGS, "Hi!")

        least_used, kept = used[-1], used[:-1]
        assert not await _saved(graph, thread_config(least_used.id))
        assert all([await _saved(graph, thread_config(c.id)) for c in kept])
    ids = set(await db_session.scalars(select(Conversation.id)))
    assert ids == {conversation.id for conversation in kept} | {new.id}


async def test_create_conversation_deletes_saved_state_an_earlier_delete_left_behind(
    db_session: AsyncSession, database_url: str
) -> None:
    left_behind: RunnableConfig = {"configurable": {"thread_id": "left-behind"}}
    async with postgres_graph(database_url) as graph:
        await graph.aupdate_state(left_behind, {"messages": [HumanMessage("Hi!")]})

        await create_conversation(db_session, graph, SETTINGS, "Hi!")

        assert not await _saved(graph, left_behind)


async def test_create_conversation_keeps_every_saved_state_when_its_commit_fails(
    db_session: AsyncSession, database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fail() -> None:
        raise RuntimeError("the database went away")

    async with postgres_graph(database_url) as graph:
        used = await _add_used(db_session, graph, SETTINGS.max_conversations)
        monkeypatch.setattr(db_session, "commit", fail)

        with pytest.raises(RuntimeError):
            await create_conversation(db_session, graph, SETTINGS, "Hi!")

        # The rows weren't deleted, so no conversation may lose its messages.
        assert all([await _saved(graph, thread_config(c.id)) for c in used])


async def test_create_conversation_still_creates_it_when_deleting_saved_state_fails(
    db_session: AsyncSession,
    database_url: str,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def fail(thread_id: str) -> None:
        raise RuntimeError("the database went away")

    async with postgres_graph(database_url) as graph:
        used = await _add_used(db_session, graph, SETTINGS.max_conversations)
        monkeypatch.setattr(_checkpointer(graph), "adelete_thread", fail)

        with caplog.at_level(logging.ERROR):
            new = await create_conversation(db_session, graph, SETTINGS, "Hi!")

        least_used = used[-1]
        # Left behind for the next cleanup, and shown by no conversation.
        assert await _saved(graph, thread_config(least_used.id))
    assert await db_session.get(Conversation, least_used.id) is None
    assert await db_session.get(Conversation, new.id) is new
    assert f"could not delete the saved state of thread {least_used.id}" in caplog.text


async def test_stream_conversation_marks_it_used_and_keeps_only_its_latest_checkpoint(
    db_session: AsyncSession, database_url: str
) -> None:
    conversation = Conversation(title="Hi!", updated_at=LONG_AGO)
    db_session.add(conversation)
    await db_session.flush()
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello!"])

    async with postgres_graph(database_url) as graph:
        events = [
            event
            async for event in stream_conversation(
                db_session,
                graph,
                conversation,
                {"messages": [HumanMessage("Hi!")]},
                chat_context(llm),
            )
        ]
        config = thread_config(conversation.id)
        checkpoints = [saved async for saved in _checkpointer(graph).alist(config)]
        state = await graph.aget_state(config)

    assert events[-1] == DoneEvent()
    assert conversation.updated_at > LONG_AGO
    assert len(checkpoints) == 1
    assert [message.text for message in state.values["messages"]] == ["Hi!", "Hello!"]
