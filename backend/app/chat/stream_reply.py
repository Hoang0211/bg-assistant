"""Writing a reply for the user: what every node that answers in text uses."""

import logging
from collections.abc import Sequence

from langchain_core.messages import AIMessage, BaseMessage
from langgraph.runtime import Runtime

from app.chat.prompts import FALLBACK_REPLY
from app.chat.state import ChatContext
from app.llm.base import ReasoningEffort

logger = logging.getLogger(__name__)


async def stream_reply(
    runtime: Runtime[ChatContext],
    model: str,
    reasoning_effort: ReasoningEffort,
    max_output_tokens: int,
    instructions: str,
    messages: Sequence[BaseMessage],
) -> AIMessage:
    """The model's reply to the conversation, its text sent to the stream as it's written.

    A reply with no text, such as a refusal, becomes a short apology, sent to the stream too, so
    the user is never left without an answer.
    """

    def on_text(piece: str) -> None:
        runtime.stream_writer({"token": piece})

    reply = await runtime.context.llm.chat(
        model, instructions, messages, [], max_output_tokens, reasoning_effort, on_text
    )
    if reply.text.strip():
        return AIMessage(reply.text)
    logger.warning("the %s reply had no text; sending the fallback reply", model)
    on_text(FALLBACK_REPLY)
    return AIMessage(FALLBACK_REPLY)
