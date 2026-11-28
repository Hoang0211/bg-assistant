from typing import Any

import pytest
from langchain_core.messages import AIMessage, HumanMessage

from app.chat.prompts import FALLBACK_REPLY
from app.chat.stream_reply import stream_reply
from app.llm.fake import FakeLLMProvider
from tests.helpers import chat_runtime

MESSAGES = [HumanMessage("Hi!")]


async def test_stream_reply_streams_the_text_and_returns_it_as_a_message() -> None:
    llm = FakeLLMProvider(["Hello there."])
    stream: list[Any] = []

    message = await stream_reply(chat_runtime(llm, stream=stream), "m", "low", 100, "", MESSAGES)

    assert message == AIMessage("Hello there.")
    assert stream == [{"token": "Hello "}, {"token": "there."}]


@pytest.mark.parametrize("text", ["", "  \n"], ids=["empty", "blank"])
async def test_stream_reply_sends_the_fallback_reply_for_a_reply_without_text(text: str) -> None:
    llm = FakeLLMProvider([text])
    stream: list[Any] = []

    message = await stream_reply(chat_runtime(llm, stream=stream), "m", "low", 100, "", MESSAGES)

    assert message == AIMessage(FALLBACK_REPLY)
    assert stream[-1] == {"token": FALLBACK_REPLY}
