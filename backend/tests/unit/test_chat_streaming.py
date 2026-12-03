from langchain_core.messages import HumanMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from pydantic import TypeAdapter

from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import WEB_LABEL, WEB_OPTIONS, WEB_QUESTION
from app.chat.state import ChatState
from app.chat.streaming import (
    ChatEvent,
    CitationsEvent,
    ClarificationEvent,
    DoneEvent,
    ErrorEvent,
    RouteEvent,
    TokenEvent,
    ToolCallEvent,
    WebSourcesEvent,
)
from app.llm.base import ChatReply, ToolCall, Usage, WebSource
from app.llm.fake import FakeLLMProvider
from tests.helpers import chat_context, chat_events

# The agent says the rulebook doesn't cover it, and offers a web search in the same reply.
OFFER = ChatReply(
    "Not covered.",
    True,
    Usage(0, 0, 0, 0),
    [ToolCall("call_1", "offer_web_search", {"query": "catan robber desert"})],
)


async def test_stream_events_sends_the_route_then_the_reply_as_it_is_written() -> None:
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello there."])

    events = await chat_events(
        build_graph(InMemorySaver()), {"messages": [HumanMessage("Hi!")]}, chat_context(llm)
    )

    assert events == [
        RouteEvent(route="other"),
        TokenEvent(text="Hello "),
        TokenEvent(text="there."),
        DoneEvent(),
    ]


async def test_stream_events_asks_before_the_web_answer_and_sends_its_pages() -> None:
    graph = build_graph(InMemorySaver())
    web_reply = ChatReply(
        "Yes.", True, Usage(0, 0, 0, 0), web_sources=[WebSource("Catan FAQ", "https://faq.example")]
    )
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), OFFER, web_reply])
    context = chat_context(llm)
    question: ChatState = {
        "messages": [HumanMessage("Can the robber go back to the desert in Catan?")]
    }

    offered = await chat_events(graph, question, context)
    answered = await chat_events(graph, Command(resume="Search the web"), context)

    # The offer isn't a lookup, so it comes only as the question, with no tool_call event.
    assert offered == [
        RouteEvent(route="rules_question"),
        TokenEvent(text="Not "),
        TokenEvent(text="covered."),
        ClarificationEvent(question=WEB_QUESTION, options=WEB_OPTIONS, multiple=False),
        DoneEvent(),
    ]
    assert answered == [
        TokenEvent(text=WEB_LABEL),
        TokenEvent(text="Yes."),
        WebSourcesEvent(pages=[{"title": "Catan FAQ", "url": "https://faq.example"}]),
        DoneEvent(),
    ]


def test_chat_event_reads_each_event_back_by_its_type() -> None:
    citation = {
        "chunk_id": 1,
        "rulebook_id": 2,
        "game_name": "Catan",
        "section_path": "Robber",
        "page_start": 9,
        "page_end": 9,
    }
    events: list[ChatEvent] = [
        RouteEvent(route="rules_question"),
        ToolCallEvent(name="find_games", args={"query": "catan"}),
        CitationsEvent.model_validate({"citations": [citation]}),
        TokenEvent(text="Yes."),
        DoneEvent(),
        ErrorEvent(message="Try again."),
    ]
    adapter = TypeAdapter(list[ChatEvent])

    assert adapter.validate_json(adapter.dump_json(events)) == events
