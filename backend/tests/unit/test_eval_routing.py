from datetime import datetime
from pathlib import Path
from typing import get_args

from langchain_core.messages import AIMessage, HumanMessage

from app.chat.nodes.router import RouteChoice
from app.chat.prompts import format_conversation
from app.chat.state import Route
from app.config import Settings, get_settings
from app.evaluation.library import read_library
from app.evaluation.routing import (
    RoutingMessage,
    RoutingResult,
    Turn,
    format_routing_report,
    read_routing_messages,
    route,
)
from app.llm.fake import FakeLLMProvider
from tests.helpers import chat_context

NOW = datetime(2026, 12, 3, 17, 5)

GREETING = RoutingMessage(id="other-1", game="Catan", message="Hi!", route="other")
SHORTER = RoutingMessage(
    id="rec-1",
    before=[
        Turn(role="user", text="A game for 3?"),
        Turn(role="assistant", text="Try Catan."),
    ],
    message="something shorter",
    route="recommendation",
)


def test_read_routing_messages_reads_each_message(tmp_path: Path) -> None:
    path = tmp_path / "messages.json"
    path.write_text(
        '{"about": "ignored", "messages": [{"id": "other-1", "game": "Catan", "message": "Hi!",'
        ' "route": "other"},'
        ' {"id": "rec-1", "before": [{"role": "user", "text": "A game for 3?"},'
        ' {"role": "assistant", "text": "Try Catan."}], "message": "something shorter",'
        ' "route": "recommendation"}]}',
        encoding="utf-8",
    )

    assert read_routing_messages(path) == [GREETING, SHORTER]


def test_routing_messages_cover_every_route_with_unique_ids_and_library_games() -> None:
    messages = read_routing_messages(Path("eval/routing_messages.json"))
    library = read_library(Path("eval/library.json"))

    assert len({message.id for message in messages}) == len(messages)
    assert {message.route for message in messages} == set(get_args(Route))
    assert {message.game for message in messages} - {None} <= {game.name for game in library.games}


async def test_route_gives_the_router_the_turns_before_and_the_message() -> None:
    llm = FakeLLMProvider([RouteChoice(route="rules_question")])

    result = await route(chat_context(llm), SHORTER)

    assert result == RoutingResult(SHORTER, "rules_question")
    conversation = [
        HumanMessage("A game for 3?"),
        AIMessage("Try Catan."),
        HumanMessage("something shorter"),
    ]
    assert llm.calls[0].parts == [format_conversation(conversation, get_settings().recent_messages)]


def test_format_routing_report_shows_the_share_right_the_matrix_and_each_miss() -> None:
    results = [
        RoutingResult(GREETING, "other"),
        RoutingResult(SHORTER, "rules_question"),
    ]

    report = format_routing_report(results, Settings(fast_model="fast"), NOW)

    assert report == (
        "# Routing eval: 2026-12-03 17:05\n"
        "\n"
        "- Each message, after the turns before it and in a chat set to its game if it has one,"
        " goes to the chat's router (fast) once.\n"
        "- Right: 1 of 2 (50%).\n"
        "\n"
        "| Right route ↓ / router's → | recommendation | rules_question | other |\n"
        "| --- | --: | --: | --: |\n"
        "| recommendation | 0 | 1 | 0 |\n"
        "| rules_question | 0 | 0 | 0 |\n"
        "| other | 0 | 0 | 1 |\n"
        "\n"
        "## Routed wrong\n"
        "\n"
        "| Message | Right | Router's | Text |\n"
        "| --- | --- | --- | --- |\n"
        "| rec-1 | recommendation | rules_question | something shorter |\n"
    )


def test_format_routing_report_says_when_none_was_routed_wrong() -> None:
    report = format_routing_report([RoutingResult(GREETING, "other")], Settings(), NOW)

    assert report.endswith("## Routed wrong\n\nNone.\n")
