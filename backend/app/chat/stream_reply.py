"""Writing a reply for the user: what every node that answers in text uses."""

import logging
from collections.abc import Sequence

from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.messages.tool import tool_call
from langgraph.runtime import Runtime

from app.chat.prompts import CUT_OFF_NOTE, FALLBACK_REPLY
from app.chat.state import ChatContext, WebPage
from app.llm.base import ReasoningEffort, Tool

logger = logging.getLogger(__name__)


async def stream_reply(
    runtime: Runtime[ChatContext],
    model: str,
    reasoning_effort: ReasoningEffort,
    max_output_tokens: int,
    instructions: str,
    messages: Sequence[BaseMessage],
    tools: Sequence[Tool] = (),
    web_search: bool = False,
    label: str = "",
) -> AIMessage:
    """The model's reply to the conversation, its text sent to the stream as it's written.

    With tools, the reply may call one instead of answering, and the message carries the call.
    With web search, the model may search the web, and the message keeps the pages it cites in
    its metadata. A label is streamed first and starts the message's text, so the code, not the
    model, says where an answer comes from. A reply with neither text nor a call, such as a
    refusal or a reply cut off inside its only call, becomes a short apology, sent to the stream
    too, so the user is never left without an answer. A reply cut off, such as at its output
    cap, is logged, and its text ends with a note saying so when the turn ends with it (no call
    goes on from it).
    """

    def on_text(piece: str) -> None:
        runtime.stream_writer({"token": piece})

    if label:
        on_text(label)
    reply = await runtime.context.llm.chat(
        model,
        instructions,
        messages,
        tools,
        max_output_tokens,
        reasoning_effort,
        on_text,
        web_search,
    )
    calls = [
        tool_call(name=call.name, args=call.arguments, id=call.id) for call in reply.tool_calls
    ]
    pages = [WebPage(title=source.title, url=source.url) for source in reply.web_sources]
    metadata = {"web_sources": pages} if pages else {}
    text = reply.text
    if not reply.complete:
        logger.warning("the %s reply was cut off before it finished", model)
        if text.strip() and not calls:
            on_text(CUT_OFF_NOTE)
            text += CUT_OFF_NOTE
    if text.strip() or calls:
        return AIMessage(label + text, tool_calls=calls, response_metadata=metadata)
    logger.warning("the %s reply had no text; sending the fallback reply", model)
    on_text(FALLBACK_REPLY)
    return AIMessage(label + FALLBACK_REPLY)
