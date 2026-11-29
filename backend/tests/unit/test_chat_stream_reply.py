from typing import Any

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.messages.tool import tool_call

from app.chat.prompts import FALLBACK_REPLY
from app.chat.stream_reply import stream_reply
from app.chat.tools import FIND_GAMES
from app.llm.base import ChatReply, Usage, WebSource
from app.llm.fake import FakeLLMProvider
from tests.helpers import chat_runtime, tool_reply

MESSAGES = [HumanMessage("Hi!")]


async def test_stream_reply_streams_the_text_and_returns_it_as_a_message() -> None:
    llm = FakeLLMProvider(["Hello there."])
    stream: list[Any] = []

    message = await stream_reply(chat_runtime(llm, stream=stream), "m", "low", 100, "", MESSAGES)

    assert message == AIMessage("Hello there.")
    assert stream == [{"token": "Hello "}, {"token": "there."}]


async def test_stream_reply_offers_the_tools_and_returns_a_call_without_the_fallback() -> None:
    llm = FakeLLMProvider([tool_reply("find_games", query="catan")])
    stream: list[Any] = []

    message = await stream_reply(
        chat_runtime(llm, stream=stream), "m", "low", 100, "", MESSAGES, [FIND_GAMES]
    )

    assert message == AIMessage(
        "", tool_calls=[tool_call(name="find_games", args={"query": "catan"}, id="call_1")]
    )
    assert stream == []
    assert llm.chat_calls[0].tools == [FIND_GAMES]


async def test_stream_reply_streams_the_label_first_and_keeps_the_web_pages_cited() -> None:
    reply = ChatReply(
        "Yes.", True, Usage(0, 0, 0, 0), web_sources=[WebSource("Catan FAQ", "https://faq.example")]
    )
    llm = FakeLLMProvider([reply])
    stream: list[Any] = []

    message = await stream_reply(
        chat_runtime(llm, stream=stream),
        "m",
        "low",
        100,
        "",
        MESSAGES,
        web_search=True,
        label="From the web:\n\n",
    )

    assert message == AIMessage(
        "From the web:\n\nYes.",
        response_metadata={"web_sources": [{"title": "Catan FAQ", "url": "https://faq.example"}]},
    )
    assert stream == [{"token": "From the web:\n\n"}, {"token": "Yes."}]
    assert llm.chat_calls[0].web_search


@pytest.mark.parametrize("text", ["", "  \n"], ids=["empty", "blank"])
async def test_stream_reply_sends_the_fallback_reply_for_a_reply_without_text(text: str) -> None:
    llm = FakeLLMProvider([text])
    stream: list[Any] = []

    message = await stream_reply(chat_runtime(llm, stream=stream), "m", "low", 100, "", MESSAGES)

    assert message == AIMessage(FALLBACK_REPLY)
    assert stream[-1] == {"token": FALLBACK_REPLY}
