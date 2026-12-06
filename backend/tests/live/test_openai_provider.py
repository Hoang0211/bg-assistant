"""Calls the real OpenAI API, so it runs only with just test-live (a few cents)."""

import pymupdf
import pytest
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from openai import AsyncOpenAI
from pydantic import BaseModel

from app.config import get_settings
from app.llm.base import ChatReply, ImagePart, Tool
from app.llm.openai import OpenAIProvider

pytestmark = pytest.mark.live


class _SearchRules(BaseModel):
    query: str


SEARCH_TOOL = Tool(
    "search_rules", "Search the Catan rulebook for the rules about a topic.", _SearchRules
)


def _provider() -> OpenAIProvider:
    api_key = get_settings().openai_api_key.get_secret_value()
    return OpenAIProvider(AsyncOpenAI(api_key=api_key, max_retries=0))


def _text_image(text: str) -> bytes:
    document = pymupdf.open()  # type: ignore[no-untyped-call]
    page = document.new_page(width=300, height=80)
    page.insert_text((20, 45), text, fontsize=20)
    png: bytes = page.get_pixmap().tobytes("png")  # type: ignore[no-untyped-call]
    return png


async def test_openai_provider_reads_the_text_in_an_image() -> None:
    completion = await _provider().complete(
        get_settings().parser_model,
        "Copy the text in the image exactly, and output nothing else.",
        [ImagePart(_text_image("Players: 2-4"))],
        max_output_tokens=200,
        reasoning_effort="low",
    )

    assert completion.complete
    assert "Players: 2-4" in completion.text
    assert completion.usage.input_tokens > 0


async def test_openai_provider_chat_calls_a_tool_then_answers_from_its_result() -> None:
    settings = get_settings()
    provider = _provider()
    instructions = "Always call search_rules before answering, and answer only from its result."
    messages: list[BaseMessage] = [HumanMessage("How many victory points win the game?")]

    async def turn() -> tuple[ChatReply, list[str]]:
        pieces: list[str] = []
        reply = await provider.chat(
            settings.chat_model,
            instructions,
            messages,
            [SEARCH_TOOL],
            settings.chat_max_output_tokens,
            "low",
            pieces.append,
        )
        assert reply.complete
        return reply, pieces

    first, _ = await turn()
    [call] = first.tool_calls
    assert call.name == "search_rules"
    assert set(call.arguments) == {"query"}

    # The call goes back into the conversation with its result, as the chat graph will send it.
    messages.append(
        AIMessage(
            first.text, tool_calls=[{"id": call.id, "name": call.name, "args": call.arguments}]
        )
    )
    messages.append(
        ToolMessage(
            "[Catan › Victory, p. 3] The first player with 10 victory points on their turn wins.",
            tool_call_id=call.id,
        )
    )
    answer, pieces = await turn()

    assert "10" in answer.text
    assert "".join(pieces) == answer.text


async def test_openai_provider_chat_replies_after_tool_calls_with_no_tools_offered() -> None:
    # A chat that had a rules question holds the agent's calls, and the nodes that answer
    # anything else, or answer after the agent's last round, offer no tools.
    settings = get_settings()
    messages: list[BaseMessage] = [
        HumanMessage("How many victory points win Catan?"),
        AIMessage(
            "",
            tool_calls=[
                {"id": "call_1", "name": "search_rules", "args": {"query": "victory points"}}
            ],
        ),
        ToolMessage(
            "[Catan › Victory, p. 3] The first player with 10 victory points on their turn wins.",
            tool_call_id="call_1",
        ),
        AIMessage("10 victory points [Catan p. 3]."),
        HumanMessage("Thanks!"),
    ]

    reply = await _provider().chat(
        settings.fast_model,
        "Reply briefly.",
        messages,
        [],
        settings.fast_max_output_tokens,
        settings.fast_reasoning_effort,
        lambda _: None,
    )

    assert reply.complete
    assert reply.text.strip()


async def test_openai_provider_chat_searches_the_web_and_lists_the_pages_it_cites() -> None:
    settings = get_settings()
    pieces: list[str] = []

    reply = await _provider().chat(
        settings.chat_model,
        "Answer in one sentence, citing your sources.",
        [HumanMessage("In what year was the board game Catan first published?")],
        [],
        settings.chat_max_output_tokens,
        "low",
        pieces.append,
        web_search=True,
    )

    assert reply.complete
    assert "1995" in reply.text
    assert reply.web_sources
    assert "".join(pieces) == reply.text
