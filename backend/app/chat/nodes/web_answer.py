"""The web answer to a rules question the rulebook doesn't cover, once the user agrees."""

from langgraph.runtime import Runtime

from app.chat.prompts import WEB_INSTRUCTIONS, WEB_LABEL
from app.chat.state import ChatContext, ChatState, ChatUpdate
from app.chat.stream_reply import stream_reply


async def web_answer(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """An answer from a web search, labelled as such and kept apart from rulebook citations: the
    pages it cites go with its message."""
    settings = runtime.context.settings
    message = await stream_reply(
        runtime,
        settings.chat_model,
        settings.chat_reasoning_effort,
        settings.chat_max_output_tokens,
        WEB_INSTRUCTIONS,
        state["messages"],
        web_search=True,
        label=WEB_LABEL,
    )
    return {"messages": [message]}
