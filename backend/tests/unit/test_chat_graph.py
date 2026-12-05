from typing import Any

from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command

from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import REPLY_INSTRUCTIONS, WEB_LABEL, WEB_OPTIONS, WEB_QUESTION
from app.chat.state import ChatState
from app.llm.base import ChatReply, ToolCall, Usage, WebSource
from app.llm.fake import FakeLLMProvider
from tests.helpers import chat_context

CONFIG: RunnableConfig = {"configurable": {"thread_id": "conversation-1"}}


async def test_graph_replies_to_a_message_that_is_neither_route() -> None:
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello! Ask me about your games."])

    state = await graph.ainvoke(
        {"messages": [HumanMessage("Hi!")]}, CONFIG, context=chat_context(llm)
    )

    assert state["route"] == "other"
    [_, answer] = state["messages"]
    assert (type(answer), answer.text) == (AIMessage, "Hello! Ask me about your games.")


async def test_graph_streams_the_replys_text_as_it_is_written() -> None:
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello there."])

    chunks: list[Any] = [
        chunk
        async for chunk in graph.astream(
            {"messages": [HumanMessage("Hi!")]},
            CONFIG,
            context=chat_context(llm),
            stream_mode="custom",
        )
    ]

    assert chunks == [{"token": "Hello "}, {"token": "there."}]


async def test_graph_keeps_the_conversation_between_messages() -> None:
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider(
        [RouteChoice(route="other"), "Hello!", RouteChoice(route="other"), "You said hi."]
    )

    await graph.ainvoke({"messages": [HumanMessage("Hi!")]}, CONFIG, context=chat_context(llm))
    state = await graph.ainvoke(
        {"messages": [HumanMessage("What did I say?")]}, CONFIG, context=chat_context(llm)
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


QUESTION: ChatState = {"messages": [HumanMessage("Can the robber go back to the desert in Catan?")]}
# The agent says the rulebook doesn't cover it, and offers a web search in the same reply.
OFFER = ChatReply(
    "The rulebook doesn't cover this.",
    True,
    Usage(0, 0, 0, 0),
    [ToolCall("call_1", "offer_web_search", {"query": "catan robber desert"})],
)


async def test_graph_answers_from_the_web_once_the_user_agrees() -> None:
    graph = build_graph(InMemorySaver())
    web_reply = ChatReply(
        "Yes, the FAQ allows it.",
        True,
        Usage(0, 0, 0, 0),
        web_sources=[WebSource("Catan FAQ", "https://faq.example")],
    )
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), OFFER, web_reply])
    context = chat_context(llm)

    stopped = await graph.ainvoke(QUESTION, CONFIG, context=context)
    [offered] = stopped["__interrupt__"]
    state = await graph.ainvoke(Command(resume="Search the web"), CONFIG, context=context)

    assert offered.value == {"question": WEB_QUESTION, "options": WEB_OPTIONS, "multiple": False}
    answer = state["messages"][-1]
    assert answer.text == WEB_LABEL + "Yes, the FAQ allows it."
    assert answer.response_metadata["web_sources"] == [
        {"title": "Catan FAQ", "url": "https://faq.example"}
    ]
    assert llm.chat_calls[-1].web_search


async def test_graph_replies_to_a_no_to_the_web_search_without_the_router() -> None:
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), OFFER, "No problem."])
    context = chat_context(llm)

    await graph.ainvoke(QUESTION, CONFIG, context=context)
    state = await graph.ainvoke(Command(resume="No thanks"), CONFIG, context=context)

    # The router would send an answer to the agent's offer back to the agent, which could
    # search again or offer again; the reply only acknowledges it, and nothing searches the web.
    assert len(llm.calls) == 1  # the router, for the question only
    _, reply_call = llm.chat_calls
    assert reply_call.instructions == REPLY_INSTRUCTIONS
    assert not reply_call.web_search
    assert state["messages"][-1].text == "No problem."
