"""The chat graph: a router, then the recommendation path or a plain reply."""

from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph

from app.chat.nodes.recommend import (
    after_filters,
    ask_players,
    extract_filters,
    query_games,
    write_recommendation,
)
from app.chat.nodes.reply import reply
from app.chat.nodes.router import route_message
from app.chat.state import ChatContext, ChatState, Route


def _after_router(state: ChatState) -> Route:
    route = state.get("route")
    assert route is not None  # the router has just written it
    return route


def build_graph(
    checkpointer: BaseCheckpointSaver[str] | None = None,
) -> CompiledStateGraph[ChatState, ChatContext, ChatState, ChatState]:
    """The compiled graph; the checkpointer saves each conversation's state between messages."""
    builder = StateGraph(ChatState, context_schema=ChatContext)
    builder.add_node("router", route_message)
    builder.add_node("reply", reply)
    builder.add_node("extract_filters", extract_filters)
    builder.add_node("ask_players", ask_players)
    builder.add_node("query_games", query_games)
    builder.add_node("write_recommendation", write_recommendation)

    builder.add_edge(START, "router")
    builder.add_conditional_edges(
        "router",
        _after_router,
        # Rules questions end here until the rules agent is added.
        {"recommendation": "extract_filters", "rules_question": END, "other": "reply"},
    )
    builder.add_conditional_edges("extract_filters", after_filters)
    # The answer goes back through the router: "4" stays on this path, while "how do I set up
    # Catan?" is answered as the rules question it is.
    builder.add_edge("ask_players", "router")
    builder.add_edge("query_games", "write_recommendation")
    builder.add_edge("write_recommendation", END)
    builder.add_edge("reply", END)
    return builder.compile(checkpointer=checkpointer)
