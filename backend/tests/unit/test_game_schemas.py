import pytest
from pydantic import ValidationError

from app.schemas.games import GameCreate, GameFilters, GameUpdate

# Just past each end of Postgres's `integer`, the type of every number and id column.
OUT_OF_RANGE = [2_147_483_648, -2_147_483_649]


def test_valid_game_is_accepted() -> None:
    game = GameCreate(name="Catan", min_players=3, max_players=4)
    assert game.model_dump() == {
        "name": "Catan",
        "description": None,
        "is_expansion": False,
        "base_game_id": None,
        "min_players": 3,
        "max_players": 4,
        "min_age": None,
        "min_play_time_minutes": None,
        "max_play_time_minutes": None,
        "year": None,
        "genres": [],
        "publisher": None,
    }


def test_base_game_id_without_is_expansion_is_rejected() -> None:
    with pytest.raises(ValidationError, match="base_game_id is only allowed for expansions"):
        GameCreate(name="Seafarers", base_game_id=1)


def test_expansion_with_base_game_id_is_accepted() -> None:
    game = GameCreate(name="Seafarers", is_expansion=True, base_game_id=1)
    assert game.base_game_id == 1


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"min_players": 4, "max_players": 2}, "max_players must be at least min_players"),
        (
            {"min_play_time_minutes": 60, "max_play_time_minutes": 30},
            "max_play_time_minutes must be at least min_play_time_minutes",
        ),
    ],
    ids=["players", "play_time"],
)
def test_range_ending_before_it_starts_is_rejected(fields: dict[str, int], message: str) -> None:
    with pytest.raises(ValidationError, match=message):
        GameCreate.model_validate({"name": "Catan", **fields})


def test_genres_are_trimmed_lowercased_and_deduplicated() -> None:
    game = GameCreate.model_validate({"name": "Catan", "genres": [" Co-op", "co-op", "Party"]})
    assert game.genres == ["co-op", "party"]


def test_name_is_stripped() -> None:
    game = GameCreate(name="  Catan ")
    assert game.name == "Catan"


@pytest.mark.parametrize("name", ["", "   ", "x" * 201])
def test_invalid_name_is_rejected(name: str) -> None:
    with pytest.raises(ValidationError):
        GameCreate(name=name)


@pytest.mark.parametrize("schema", [GameCreate, GameUpdate])
def test_publisher_longer_than_its_column_is_rejected(
    schema: type[GameCreate] | type[GameUpdate],
) -> None:
    with pytest.raises(ValidationError):
        schema.model_validate({"name": "Catan", "publisher": "x" * 201})


def test_update_rejects_values_outside_the_shared_limits() -> None:
    with pytest.raises(ValidationError):
        GameUpdate.model_validate({"min_players": 0})


@pytest.mark.parametrize("value", OUT_OF_RANGE)
@pytest.mark.parametrize(
    "field",
    [
        "base_game_id",
        "min_players",
        "max_players",
        "min_age",
        "min_play_time_minutes",
        "max_play_time_minutes",
        "year",
    ],
)
@pytest.mark.parametrize("schema", [GameCreate, GameUpdate])
def test_a_number_past_its_column_is_rejected(
    schema: type[GameCreate] | type[GameUpdate], field: str, value: int
) -> None:
    with pytest.raises(ValidationError, match=field):
        schema.model_validate({"name": "Catan", "is_expansion": True, field: value})


def test_numbers_at_the_ends_of_their_column_are_accepted() -> None:
    game = GameCreate.model_validate(
        {
            "name": "Catan",
            "is_expansion": True,
            "base_game_id": 2_147_483_647,
            "min_players": 2_147_483_647,
            "max_players": 2_147_483_647,
            "min_age": 2_147_483_647,
            "max_play_time_minutes": 2_147_483_647,
            "year": -2_147_483_648,
        }
    )

    assert game.year == -2_147_483_648


@pytest.mark.parametrize("value", OUT_OF_RANGE)
@pytest.mark.parametrize("field", ["players", "base_game_id"])
def test_filters_reject_a_number_past_its_column(field: str, value: int) -> None:
    with pytest.raises(ValidationError, match=field):
        GameFilters.model_validate({field: value})


def test_update_dumps_only_the_fields_that_were_sent() -> None:
    update = GameUpdate.model_validate({"max_players": 5})
    assert update.model_dump(exclude_unset=True) == {"max_players": 5}
