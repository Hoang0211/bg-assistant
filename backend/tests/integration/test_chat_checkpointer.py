import uuid

from langchain_core.messages import HumanMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.types import Command
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.chat.checkpointer import create_checkpoint_pool
from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import WEB_LABEL, WEB_QUESTION
from app.chat.state import ChatState
from app.config import get_settings
from app.llm.base import ChatReply, ToolCall, Usage
from app.llm.fake import FakeLLMProvider
from tests.helpers import chat_context, postgres_graph

HI: ChatState = {"messages": [HumanMessage("Hi!")]}


def _conversation(thread_id: str | None = None) -> RunnableConfig:
    return {"configurable": {"thread_id": thread_id or uuid.uuid4().hex}}


async def test_checkpointer_keeps_a_conversation_after_a_restart(database_url: str) -> None:
    conversation = _conversation()
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello!"])
    async with postgres_graph(database_url) as graph:
        await graph.ainvoke(HI, conversation, context=chat_context(llm))

    async with postgres_graph(database_url) as graph:
        state = await graph.aget_state(conversation)

    assert [message.text for message in state.values["messages"]] == ["Hi!", "Hello!"]
    assert state.values["route"] == "other"


async def test_checkpointer_resumes_a_waiting_question_after_a_restart(database_url: str) -> None:
    conversation = _conversation()
    offer = ChatReply(
        "Not covered.",
        True,
        Usage(0, 0, 0, 0),
        [ToolCall("call_1", "offer_web_search", {"query": "catan robber desert"})],
    )
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), offer, "Yes."])
    question: ChatState = {"messages": [HumanMessage("Can the robber go on the desert?")]}
    async with postgres_graph(database_url) as graph:
        await graph.ainvoke(question, conversation, context=chat_context(llm))

    async with postgres_graph(database_url) as graph:
        waiting = await graph.aget_state(conversation)
        state = await graph.ainvoke(
            Command(resume="Search the web"), conversation, context=chat_context(llm)
        )

    [asked] = waiting.interrupts
    assert asked.value["question"] == WEB_QUESTION
    assert state["messages"][-1].text == WEB_LABEL + "Yes."


async def test_checkpointer_keeps_each_conversation_apart(database_url: str) -> None:
    first, second = _conversation(), _conversation()
    llm = FakeLLMProvider(
        [RouteChoice(route="other"), "Hello!", RouteChoice(route="other"), "Bye!"]
    )
    async with postgres_graph(database_url) as graph:
        await graph.ainvoke(HI, first, context=chat_context(llm))
        await graph.ainvoke(
            {"messages": [HumanMessage("Goodbye.")]}, second, context=chat_context(llm)
        )
        first_state = await graph.aget_state(first)

    assert [message.text for message in first_state.values["messages"]] == ["Hi!", "Hello!"]
    # The second conversation's reply was written from its own message only.
    assert [message.text for message in llm.chat_calls[1].messages] == ["Goodbye."]


async def test_checkpoint_pool_replaces_a_connection_the_database_dropped(
    database_url: str, db_engine: AsyncEngine
) -> None:
    settings = get_settings().model_copy(update={"database_url": database_url})
    llm = FakeLLMProvider(
        [RouteChoice(route="other"), "Hello!", RouteChoice(route="other"), "Hello again!"]
    )
    async with create_checkpoint_pool(settings) as pool:
        graph = build_graph(AsyncPostgresSaver(pool))
        await graph.ainvoke(HI, _conversation(), context=chat_context(llm))
        async with pool.connection() as connection:
            pid = connection.info.backend_pid
        # The database ends the pool's connection, as a restart of the database would.
        async with db_engine.connect() as admin:
            await admin.execute(text("SELECT pg_terminate_backend(:pid)"), {"pid": pid})

        state = await graph.ainvoke(HI, _conversation(), context=chat_context(llm))

    assert state["messages"][-1].text == "Hello again!"


async def test_checkpointer_deletes_a_conversations_state(database_url: str) -> None:
    thread_id = uuid.uuid4().hex
    conversation = _conversation(thread_id)
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello!"])
    async with postgres_graph(database_url) as graph:
        await graph.ainvoke(HI, conversation, context=chat_context(llm))
        checkpointer = graph.checkpointer
        assert isinstance(checkpointer, AsyncPostgresSaver)
        await checkpointer.adelete_thread(thread_id)
        state = await graph.aget_state(conversation)

    assert state.values == {}
