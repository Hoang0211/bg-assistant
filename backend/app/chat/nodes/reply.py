"""The reply to a message that's neither a recommendation request nor a rules question."""

from langgraph.runtime import Runtime

from app.chat.prompts import REPLY_INSTRUCTIONS
from app.chat.state import ChatContext, ChatState, ChatUpdate
from app.chat.stream_reply import stream_reply


async def reply(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """A short reply, such as to a greeting or "what can you do?", from the whole conversation."""
    settings = runtime.context.settings
    message = await stream_reply(
        runtime,
        settings.fast_model,
        settings.fast_reasoning_effort,
        settings.fast_max_output_tokens,
        REPLY_INSTRUCTIONS,
        state["messages"],
    )
    return {"messages": [message]}
