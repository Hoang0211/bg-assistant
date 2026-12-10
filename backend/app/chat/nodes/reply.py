"""The reply to a message that's neither a recommendation request nor a rules question."""

from langgraph.runtime import Runtime

from app.chat.prompts import REPLY_INSTRUCTIONS
from app.chat.scope import scope_note
from app.chat.state import ChatContext, ChatState, ChatUpdate
from app.chat.stream_reply import stream_reply


async def reply(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """A short reply, such as to a greeting or "what can you do?", from the whole conversation,
    told which game the chat is about as the rules agent is, so "which game are we on?" gets an
    answer."""
    settings = runtime.context.settings
    scope = await scope_note(runtime.context, state)
    message = await stream_reply(
        runtime,
        settings.fast_model,
        settings.fast_reasoning_effort,
        settings.fast_max_output_tokens,
        REPLY_INSTRUCTIONS,
        [*state["messages"], *([scope] if scope is not None else [])],
    )
    return {"messages": [message]}
