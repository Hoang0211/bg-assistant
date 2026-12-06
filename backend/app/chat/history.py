"""A conversation's saved messages as the chat shows them when it's opened again: what the user
and the assistant said, without the lookups, and each answer with what the live stream gave it.
"""

from collections.abc import Sequence
from typing import Literal

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, ToolMessage
from pydantic import BaseModel

from app.chat.prompts import WEB_QUESTION
from app.chat.state import Citation, RecommendationResult, WebPage
from app.chat.tools import ASK_USER, OFFER_WEB_SEARCH, AskUserArgs


class HistoryMessage(BaseModel):
    """One message of the chat; only an assistant's has citations, web pages or game cards."""

    role: Literal["user", "assistant"]
    text: str
    citations: list[Citation] = []  # the excerpts its searches found
    web_sources: list[WebPage] = []  # a web answer's pages
    recommendations: RecommendationResult | None = None  # a recommendation's game cards


def _question(message: AIMessage) -> tuple[str, str] | None:
    """The tool call id and text of the question the message asks the user, if it asks one."""
    for call in message.tool_calls:
        if call["name"] == ASK_USER.name:
            question = AskUserArgs.model_validate(call["args"]).question
        elif call["name"] == OFFER_WEB_SEARCH.name:
            question = WEB_QUESTION
        else:
            continue
        assert call["id"] is not None  # stream_reply copies each call's id from the provider
        return call["id"], question
    return None


def chat_history(messages: Sequence[AnyMessage]) -> list[HistoryMessage]:
    """The messages to show, in order.

    A search's excerpts go with the next answer, as the stream sends them before it. A question
    the agent asked is shown with its answer, so the one still waiting isn't: it comes with its
    options instead.
    """
    shown: list[HistoryMessage] = []
    citations: list[Citation] = []
    questions: dict[str, str] = {}  # by the id of the tool call that asked it
    for message in messages:
        if isinstance(message, HumanMessage):
            shown.append(HistoryMessage(role="user", text=message.text))
        elif isinstance(message, AIMessage):
            if message.text:
                metadata = message.response_metadata
                shown.append(
                    HistoryMessage(
                        role="assistant",
                        text=message.text,
                        citations=citations,
                        web_sources=metadata.get("web_sources", []),
                        recommendations=metadata.get("recommendations"),
                    )
                )
                citations = []
            if asked := _question(message):
                call_id, question = asked
                questions[call_id] = question
        elif isinstance(message, ToolMessage):
            if message.tool_call_id in questions:
                shown.append(HistoryMessage(role="assistant", text=questions[message.tool_call_id]))
                shown.append(HistoryMessage(role="user", text=message.text))
            elif message.artifact:
                citations = [*citations, *message.artifact]
    return shown
