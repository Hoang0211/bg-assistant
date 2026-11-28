"""The first node of every message: which path answers it."""

import logging

from langgraph.runtime import Runtime
from pydantic import BaseModel

from app.chat.prompts import ROUTER_INSTRUCTIONS, format_conversation
from app.chat.state import ChatContext, ChatState, ChatUpdate, Route

logger = logging.getLogger(__name__)


class RouteChoice(BaseModel):
    route: Route


async def route_message(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """The route for the user's last message, read from it and the turns before it.

    A reply with no route, cut off or refused, goes to the plain reply, which answers anything
    without making up rules or recommendations.
    """
    settings = runtime.context.settings
    completion = await runtime.context.llm.complete_structured(
        settings.fast_model,
        ROUTER_INSTRUCTIONS,
        [format_conversation(state["messages"], settings.recent_messages)],
        RouteChoice,
        settings.fast_max_output_tokens,
        settings.fast_reasoning_effort,
    )
    if completion.value is None:
        logger.warning("the router gave no route; replying without one")
        return {"route": "other"}
    return {"route": completion.value.route}
