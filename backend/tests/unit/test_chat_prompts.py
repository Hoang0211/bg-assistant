from typing import Any, cast

import pytest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from app.chat.prompts import (
    WEB_QUESTION,
    format_conversation,
    format_genres,
    format_recommendations,
    format_scope,
)
from app.chat.state import GameCard, RecommendationResult
from app.db.models import Game
from app.retrieval.recommend import RelaxedFilter


def _card(name: str, **details: Any) -> GameCard:
    unknown: dict[str, Any] = {
        "is_expansion": False,
        "min_players": None,
        "max_players": None,
        "min_play_time_minutes": None,
        "max_play_time_minutes": None,
        "min_age": None,
        "genres": [],
        "description": None,
    }
    return cast(GameCard, {"id": 1, "name": name, **unknown, **details})


def _result(
    games: list[GameCard], total: int, relaxed: list[RelaxedFilter] | None = None
) -> RecommendationResult:
    return RecommendationResult(games=games, total=total, relaxed=relaxed or [])


def test_format_conversation_writes_each_message_with_its_speaker() -> None:
    messages = [
        HumanMessage("Can I trade with the bank?"),
        AIMessage("", tool_calls=[{"id": "call_1", "name": "search_rules", "args": {}}]),
        ToolMessage(
            "[Catan › Trade, p. 6] Trade 4:1 with the bank.",
            tool_call_id="call_1",
            name="search_rules",
        ),
        AIMessage("Yes, at 4:1 [p. 6]."),
        HumanMessage("Thanks!"),
    ]

    assert format_conversation(messages, limit=10) == (
        "User: Can I trade with the bank?\n\nAssistant: Yes, at 4:1 [p. 6].\n\nUser: Thanks!"
    )


def test_format_conversation_writes_the_agents_question_and_the_users_answer() -> None:
    question = {"question": "Which expansions are in play?", "options": [], "multiple": True}
    messages = [
        HumanMessage("Can ships move past the robber?"),
        AIMessage("", tool_calls=[{"id": "call_1", "name": "ask_user", "args": question}]),
        ToolMessage("Seafarers", tool_call_id="call_1", name="ask_user"),
    ]

    assert format_conversation(messages, limit=10) == (
        "User: Can ships move past the robber?\n\n"
        "Assistant: Which expansions are in play?\n\n"
        "User: Seafarers"
    )


def test_format_conversation_writes_the_web_search_offer_and_the_users_answer() -> None:
    offer = {"id": "call_1", "name": "offer_web_search", "args": {"query": "catan robber desert"}}
    messages = [
        AIMessage("The rulebook doesn't cover this.", tool_calls=[offer]),
        ToolMessage("No thanks", tool_call_id="call_1", name="offer_web_search"),
    ]

    assert format_conversation(messages, limit=10) == (
        "Assistant: The rulebook doesn't cover this.\n\n"
        f"Assistant: {WEB_QUESTION}\n\n"
        "User: No thanks"
    )


def test_format_conversation_keeps_only_the_latest_messages() -> None:
    messages = [HumanMessage("One"), AIMessage("Two"), HumanMessage("Three")]

    assert format_conversation(messages, limit=2) == "Assistant: Two\n\nUser: Three"


@pytest.mark.parametrize(
    ("genres", "text"),
    [
        (["Cooperative", "Party"], "The library's genres: Cooperative, Party"),
        ([], "The library's games have no genres yet."),
    ],
    ids=["genres", "none"],
)
def test_format_genres_lists_the_librarys_genres(genres: list[str], text: str) -> None:
    assert format_genres(genres) == text


def test_format_recommendations_lists_each_game_best_first_with_its_details() -> None:
    pandemic = _card(
        "Pandemic",
        min_players=2,
        max_players=4,
        min_play_time_minutes=45,
        max_play_time_minutes=60,
        min_age=8,
        genres=["Cooperative", "Strategy"],
        description="Stop four diseases together.",
    )
    seafarers = _card("Seafarers", is_expansion=True)

    assert format_recommendations(_result([pandemic, seafarers], total=7)) == (
        "Games from the library that fit the request, best first (2 of the 7 that fit):\n"
        "1. Pandemic (2–4 players; 45–60 minutes; ages 8+; genres Cooperative, Strategy): "
        "Stop four diseases together.\n"
        "2. Seafarers (an expansion)"
    )


@pytest.mark.parametrize(
    ("players", "text"),
    [
        ((2, 2), "1. Azul (2 players)"),
        ((2, None), "1. Azul (2+ players)"),
        ((None, 4), "1. Azul (up to 4 players)"),
        ((None, None), "1. Azul"),
    ],
    ids=["exact", "no most", "no fewest", "unknown"],
)
def test_format_recommendations_writes_each_range_from_what_is_known(
    players: tuple[int | None, int | None], text: str
) -> None:
    azul = _card("Azul", min_players=players[0], max_players=players[1])

    lines = format_recommendations(_result([azul], total=1)).splitlines()

    assert lines[1] == text


@pytest.mark.parametrize(
    ("relaxed", "text"),
    [
        (["max_play_time"], "To find these, the search dropped the play time from the request."),
        (
            ["max_play_time", "genres"],
            "To find these, the search dropped the play time and the genres from the request.",
        ),
    ],
    ids=["play time", "play time and genres"],
)
def test_format_recommendations_says_what_the_search_dropped(
    relaxed: list[RelaxedFilter], text: str
) -> None:
    result = _result([_card("Azul")], total=1, relaxed=relaxed)

    assert format_recommendations(result).splitlines()[-1] == text


@pytest.mark.parametrize(
    ("relaxed", "text"),
    [
        ([], "No game in the library fits the request."),
        (
            ["genres"],
            "No game in the library fits the request, even with the genres dropped from it.",
        ),
    ],
    ids=["nothing dropped", "genres dropped"],
)
def test_format_recommendations_says_when_no_game_fits(
    relaxed: list[RelaxedFilter], text: str
) -> None:
    assert format_recommendations(_result([], total=0, relaxed=relaxed)) == text


@pytest.mark.parametrize(
    ("expansions", "text"),
    [
        (
            [Game(id=7, name="Seafarers"), Game(id=8, name="Cities & Knights")],
            "The chat is about Catan (id 3), with the expansions Seafarers (id 7), "
            "Cities & Knights (id 8) in play.",
        ),
        ([], "The chat is about Catan (id 3), with no expansions in play."),
    ],
    ids=["expansions", "none"],
)
def test_format_scope_names_the_game_and_the_expansions_in_play_with_their_ids(
    expansions: list[Game], text: str
) -> None:
    assert format_scope(Game(id=3, name="Catan"), expansions) == text
