"""The graph's stream as the chat's events: what a client needs to show a reply as it's written,
without knowing the graph's nodes or LangChain's messages.

Each event is a model whose `type` says which one it is, so the API can publish their schema and
the frontend's types are generated from it. The events don't know about HTTP, so the API and the
terminal chat send the same ones.
"""

from collections.abc import AsyncIterator, Iterator
from typing import Annotated, Any, Literal

from langchain_core.messages import AIMessage, AnyMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langgraph.types import Command
from pydantic import BaseModel, Field

from app.chat.graph import ChatGraph
from app.chat.state import ChatContext, ChatState, ChatUpdate, Citation, GameCard, Route, WebPage
from app.chat.tools import LOOKUPS
from app.retrieval.recommend import RelaxedFilter


class RouteEvent(BaseModel):
    """Which path the user's message took."""

    type: Literal["route"] = "route"
    route: Route


class TokenEvent(BaseModel):
    """A piece of a reply's text, as it's written."""

    type: Literal["token"] = "token"
    text: str


class ToolCallEvent(BaseModel):
    """The rules agent is looking something up: a game by its name, or the rules."""

    type: Literal["tool_call"] = "tool_call"
    name: str
    args: dict[str, Any]


class CitationsEvent(BaseModel):
    """The excerpts a search found, which the answer's "[Catan p. 12]" point to."""

    type: Literal["citations"] = "citations"
    citations: list[Citation]


class RecommendationsEvent(BaseModel):
    """The games a recommendation search found, best first."""

    type: Literal["recommendations"] = "recommendations"
    games: list[GameCard]
    total: int  # how many games fit, past the limit too
    relaxed: list[RelaxedFilter]  # the filters dropped to find any


class WebSourcesEvent(BaseModel):
    """The pages a web answer cites."""

    type: Literal["web_sources"] = "web_sources"
    pages: list[WebPage]


class ClarificationEvent(BaseModel):
    """A question the run stopped on; the answer resumes it."""

    type: Literal["clarification"] = "clarification"
    question: str
    options: list[str]
    multiple: bool


class DoneEvent(BaseModel):
    """The run ended, with an answer or a question; a stream that ends with neither this nor an
    error was cut off."""

    type: Literal["done"] = "done"


class ErrorEvent(BaseModel):
    """The run failed and the stream ends; the message says what the user can do."""

    type: Literal["error"] = "error"
    message: str


# A named alias, so the API's schema publishes the union itself and the frontend gets one
# ChatEvent type to narrow by `type`.
type ChatEvent = Annotated[
    RouteEvent
    | TokenEvent
    | ToolCallEvent
    | CitationsEvent
    | RecommendationsEvent
    | WebSourcesEvent
    | ClarificationEvent
    | DoneEvent
    | ErrorEvent,
    Field(discriminator="type"),
]

_LOOKUP_NAMES = {tool.name for tool in LOOKUPS}


def _message_events(message: AnyMessage) -> Iterator[ChatEvent]:
    """The events one message gives: a tool_call for each lookup an agent's message calls and
    web_sources for a web answer's pages, or citations for the excerpts a search found. Questions
    to the user come as the run's interrupt instead."""
    if isinstance(message, AIMessage):
        for call in message.tool_calls:
            if call["name"] in _LOOKUP_NAMES:
                yield ToolCallEvent(name=call["name"], args=call["args"])
        if pages := message.response_metadata.get("web_sources"):
            yield WebSourcesEvent(pages=pages)
    # Only a search's message carries excerpts; one that found none has an empty list.
    elif isinstance(message, ToolMessage) and message.artifact:
        yield CitationsEvent(citations=message.artifact)


def _update_events(update: ChatUpdate) -> Iterator[ChatEvent]:
    if "route" in update:
        yield RouteEvent(route=update["route"])
    for message in update.get("messages", []):
        yield from _message_events(message)
    if "recommendations" in update:
        yield RecommendationsEvent(**update["recommendations"])


async def stream_events(
    graph: ChatGraph,
    run: ChatState | Command[str],
    config: RunnableConfig,
    context: ChatContext,
) -> AsyncIterator[ChatEvent]:
    """The events of one run: the user's new message, or the answer to the question the last
    run stopped on (`Command(resume=answer)`). The last event is always `done`."""
    async for part in graph.astream(
        run, config, context=context, stream_mode=["updates", "custom"], version="v2"
    ):
        if part["type"] == "custom":
            yield TokenEvent(text=part["data"]["token"])
            continue
        assert part["type"] == "updates"  # the only other mode asked for
        for node, update in part["data"].items():
            if node == "__interrupt__":
                for stop in update:
                    yield ClarificationEvent(**stop.value)
            else:
                for event in _update_events(update):
                    yield event
    yield DoneEvent()
