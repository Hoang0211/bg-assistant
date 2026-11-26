from typing import Any

import pytest

from app.retrieval.recommend import RecommendationFilter

NOTHING_ASKED: dict[str, Any] = {
    "players": None,
    "max_play_time": None,
    "youngest_age": None,
    "genres": [],
    "mood": [],
    "include_expansions": False,
}


def test_recommendation_filter_requires_every_field() -> None:
    # OpenAI's strict mode accepts no defaults other than null, so none are set.
    assert all(field.is_required() for field in RecommendationFilter.model_fields.values())


@pytest.mark.parametrize(
    ("asked", "has_criteria"),
    [
        ({}, False),
        ({"include_expansions": True}, False),
        ({"players": 4}, True),
        ({"max_play_time": 60}, True),
        ({"youngest_age": 8}, True),
        ({"genres": ["cooperative"]}, True),
        ({"mood": ["relaxing"]}, True),
    ],
    ids=["nothing", "expansions only", "players", "play time", "age", "genres", "mood"],
)
def test_recommendation_filter_has_criteria_when_anything_is_asked(
    asked: dict[str, Any], has_criteria: bool
) -> None:
    wanted = RecommendationFilter(**{**NOTHING_ASKED, **asked})

    assert wanted.has_criteria() is has_criteria
