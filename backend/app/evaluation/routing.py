"""The routing eval: send each labelled message to the chat's router and count the routes it got
right."""

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Literal, get_args

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage
from langgraph.runtime import Runtime
from pydantic import BaseModel

from app.chat.nodes.router import route_message
from app.chat.state import ChatContext, ChatState, Route
from app.config import Settings
from app.evaluation.chat import chat_scope


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    text: str


class RoutingMessage(BaseModel):
    id: str
    game: str | None = None  # the game the chat is set to
    before: list[Turn] = []  # the conversation so far, oldest first
    message: str
    route: Route  # the right one


class RoutingMessages(BaseModel):
    messages: list[RoutingMessage]


def read_routing_messages(path: Path) -> list[RoutingMessage]:
    return RoutingMessages.model_validate_json(path.read_text(encoding="utf-8")).messages


@dataclass(frozen=True)
class RoutingResult:
    message: RoutingMessage
    route: Route  # the router's


def _conversation(message: RoutingMessage) -> list[AnyMessage]:
    turns: list[AnyMessage] = [
        HumanMessage(turn.text) if turn.role == "user" else AIMessage(turn.text)
        for turn in message.before
    ]
    return [*turns, HumanMessage(message.message)]


async def route(context: ChatContext, message: RoutingMessage) -> RoutingResult:
    """The route the chat's router gives the message, after the turns before it, in a chat set
    to the message's game if it has one."""
    state: ChatState = {"messages": _conversation(message)}
    if message.game is not None:
        async with context.sessionmaker() as session:
            state["game_id"], state["expansion_ids"] = await chat_scope(session, message.game, [])
    update = await route_message(state, Runtime(context=context))
    got = update.get("route")
    assert got is not None  # the router always writes one
    return RoutingResult(message, got)


_ROUTES: tuple[Route, ...] = get_args(Route)


def format_routing_report(results: list[RoutingResult], settings: Settings, now: datetime) -> str:
    """The accuracy, the confusion matrix (the right route by row, the router's by column) and
    each message routed wrong."""
    right = sum(result.route == result.message.route for result in results)
    matrix = [
        f"| {expected} | "
        + " | ".join(
            str(sum(r.message.route == expected and r.route == got for r in results))
            for got in _ROUTES
        )
        + " |"
        for expected in _ROUTES
    ]
    misses = [
        f"| {r.message.id} | {r.message.route} | {r.route} | {r.message.message} |"
        for r in results
        if r.route != r.message.route
    ]
    lines = [
        f"# Routing eval: {now:%Y-%m-%d %H:%M}",
        "",
        "- Each message, after the turns before it and in a chat set to its game if it has one,"
        f" goes to the chat's router ({settings.fast_model}) once.",
        f"- Right: {right} of {len(results)} ({right / len(results):.0%}).",
        "",
        "| Right route ↓ / router's → | " + " | ".join(_ROUTES) + " |",
        "| --- | " + " | ".join("--:" for _ in _ROUTES) + " |",
        *matrix,
        "",
        "## Routed wrong",
        "",
        *(
            ["| Message | Right | Router's | Text |", "| --- | --- | --- | --- |", *misses]
            if misses
            else ["None."]
        ),
    ]
    return "\n".join(lines) + "\n"
