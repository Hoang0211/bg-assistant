from typing import Any

from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.state import ChatContext
from app.config import get_settings
from app.llm.fake import FakeLLMProvider

CONFIG: RunnableConfig = {"configurable": {"thread_id": "conversation-1"}}


def _context(llm: FakeLLMProvider) -> ChatContext:
    # The plain reply never opens a session.
    return ChatContext(get_settings(), llm, async_sessionmaker())


async def test_graph_replies_to_a_message_that_is_neither_route() -> None:
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello! Ask me about your games."])

    state = await graph.ainvoke({"messages": [HumanMessage("Hi!")]}, CONFIG, context=_context(llm))

    assert state["route"] == "other"
    [_, answer] = state["messages"]
    assert (type(answer), answer.text) == (AIMessage, "Hello! Ask me about your games.")


async def test_graph_streams_the_replys_text_as_it_is_written() -> None:
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello there."])

    chunks: list[Any] = [
        chunk
        async for chunk in graph.astream(
            {"messages": [HumanMessage("Hi!")]}, CONFIG, context=_context(llm), stream_mode="custom"
        )
    ]

    assert chunks == [{"token": "Hello "}, {"token": "there."}]


async def test_graph_keeps_the_conversation_between_messages() -> None:
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider(
        [RouteChoice(route="other"), "Hello!", RouteChoice(route="other"), "You said hi."]
    )

    await graph.ainvoke({"messages": [HumanMessage("Hi!")]}, CONFIG, context=_context(llm))
    state = await graph.ainvoke(
        {"messages": [HumanMessage("What did I say?")]}, CONFIG, context=_context(llm)
    )

    assert [message.text for message in state["messages"]] == [
        "Hi!",
        "Hello!",
        "What did I say?",
        "You said hi.",
    ]
    # The second reply was written from the whole conversation.
    assert [message.text for message in llm.chat_calls[1].messages] == [
        "Hi!",
        "Hello!",
        "What did I say?",
    ]
