from typing import Any

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.messages.tool import tool_call

from app.chat.prompts import CUT_OFF_NOTE, FALLBACK_REPLY
from app.chat.stream_reply import stream_reply
from app.chat.tools import FIND_GAMES
from app.llm.base import ChatReply, ToolCall, Usage, WebSource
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


async def test_stream_reply_ends_a_reply_cut_off_before_it_finished_with_a_note(
    caplog: pytest.LogCaptureFixture,
) -> None:
    llm = FakeLLMProvider([ChatReply("The robber moves", False, Usage(0, 0, 0, 0))])
    stream: list[Any] = []

    message = await stream_reply(chat_runtime(llm, stream=stream), "m", "low", 100, "", MESSAGES)

    assert message == AIMessage("The robber moves" + CUT_OFF_NOTE)
    assert stream[-1] == {"token": CUT_OFF_NOTE}
    assert "the m reply was cut off" in caplog.text


async def test_stream_reply_adds_no_note_to_a_finished_reply(
    caplog: pytest.LogCaptureFixture,
) -> None:
    llm = FakeLLMProvider([ChatReply("The robber moves.", True, Usage(0, 0, 0, 0))])

    message = await stream_reply(chat_runtime(llm), "m", "low", 100, "", MESSAGES)

    assert message == AIMessage("The robber moves.")
    assert "cut off" not in caplog.text


async def test_stream_reply_adds_no_note_to_a_cut_off_reply_whose_call_goes_on() -> None:
    reply = ChatReply(
        "Let me check.", False, Usage(0, 0, 0, 0), [ToolCall("call_1", "find_games", {"q": "x"})]
    )
    llm = FakeLLMProvider([reply])

    message = await stream_reply(chat_runtime(llm), "m", "low", 100, "", MESSAGES, [FIND_GAMES])

    # The agent runs the call and goes on, so the turn isn't over.
    assert message.text == "Let me check."


@pytest.mark.parametrize(
    ("text", "complete"),
    [("", True), ("  \n", True), ("", False)],
    # A reply cut off inside its only call has neither: the apology, with no note, is the answer.
    ids=["empty", "blank", "cut off"],
)
async def test_stream_reply_sends_the_fallback_reply_for_a_reply_without_text(
    text: str, complete: bool
) -> None:
    llm = FakeLLMProvider([ChatReply(text, complete, Usage(0, 0, 0, 0))])
    stream: list[Any] = []

    message = await stream_reply(chat_runtime(llm, stream=stream), "m", "low", 100, "", MESSAGES)

    assert message == AIMessage(FALLBACK_REPLY)
    assert stream[-1] == {"token": FALLBACK_REPLY}
