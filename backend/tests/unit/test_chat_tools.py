import json

from app.chat.tools import GameFamily, GameMatch, RulebookState, format_games


def test_format_games_lists_each_family_with_its_expansions_as_json() -> None:
    families = [
        GameFamily(
            GameMatch(1, "Catan", False, RulebookState.SEARCHABLE),
            [GameMatch(2, "Seafarers", True, RulebookState.PROCESSING)],
        ),
        GameFamily(GameMatch(5, "Extra Pepper", True, RulebookState.NONE), []),
    ]

    assert json.loads(format_games(families)) == [
        {
            "id": 1,
            "name": "Catan",
            "rulebook": "searchable",
            "kind": "base game",
            "expansions": [{"id": 2, "name": "Seafarers", "rulebook": "still being processed"}],
        },
        {
            "id": 5,
            "name": "Extra Pepper",
            "rulebook": "no searchable rulebook",
            "kind": "expansion; its base game isn't in the library",
            "expansions": [],
        },
    ]


def test_format_games_returns_an_empty_list_when_nothing_matches() -> None:
    assert format_games([]) == "[]"
