from typing import Any

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Game
from app.retrieval.recommend import (
    RecommendationFilter,
    Recommendations,
    library_genres,
    recommend_games,
)
from tests.helpers import wanted

LIMIT = 10


async def _add_game(db_session: AsyncSession, name: str, **fields: Any) -> Game:
    game = Game(name=name, **fields)
    db_session.add(game)
    await db_session.flush()
    return game


async def _names(
    db_session: AsyncSession, wanted: RecommendationFilter, limit: int = LIMIT
) -> list[str]:
    result = await recommend_games(db_session, wanted, limit)
    return [game.name for game in result.games]


async def test_recommend_games_returns_the_games_that_seat_everyone(
    db_session: AsyncSession,
) -> None:
    await _add_game(db_session, "One to three", min_players=1, max_players=3)
    await _add_game(db_session, "Two to four", min_players=2, max_players=4)
    await _add_game(db_session, "Three to six", min_players=3, max_players=6)
    await _add_game(db_session, "Five to eight", min_players=5, max_players=8)
    await _add_game(db_session, "Two or more", min_players=2)
    await _add_game(db_session, "Unknown")

    assert await _names(db_session, wanted(players=4)) == ["Three to six", "Two to four"]


async def test_recommend_games_compares_the_play_time_with_the_games_longest(
    db_session: AsyncSession,
) -> None:
    await _add_game(db_session, "Short", min_play_time_minutes=30, max_play_time_minutes=45)
    await _add_game(db_session, "Long", min_play_time_minutes=60, max_play_time_minutes=120)
    await _add_game(db_session, "No longest", min_play_time_minutes=30)
    await _add_game(db_session, "Exactly an hour", max_play_time_minutes=60)

    assert await _names(db_session, wanted(max_play_time=60)) == ["Exactly an hour", "Short"]


async def test_recommend_games_returns_the_games_the_youngest_player_is_old_enough_for(
    db_session: AsyncSession,
) -> None:
    await _add_game(db_session, "Six and up", min_age=6)
    await _add_game(db_session, "Eight and up", min_age=8)
    await _add_game(db_session, "Ten and up", min_age=10)
    await _add_game(db_session, "Unknown")

    assert await _names(db_session, wanted(youngest_age=8)) == ["Eight and up", "Six and up"]


async def test_recommend_games_matches_any_genre_ignoring_case_most_matched_first(
    db_session: AsyncSession,
) -> None:
    await _add_game(db_session, "Azul", genres=["Strategy"])
    await _add_game(db_session, "Pandemic", genres=["Cooperative", "Strategy"])
    await _add_game(db_session, "Codenames", genres=["Party"])

    names = await _names(db_session, wanted(genres=["strategy", "COOPERATIVE"]))

    assert names == ["Pandemic", "Azul"]


async def test_recommend_games_ranks_by_mood_words_without_leaving_any_game_out(
    db_session: AsyncSession,
) -> None:
    await _add_game(db_session, "Azul", description="Draft tiles to decorate a palace.")
    await _add_game(db_session, "Catan", description="Trade resources and build roads.")
    await _add_game(db_session, "Brass")

    # "trading" matches "Trade" by its stem; the others still come, after it, by name.
    names = await _names(db_session, wanted(mood=["trading game"]))

    assert names == ["Catan", "Azul", "Brass"]


@pytest.mark.parametrize(
    ("include_expansions", "names"),
    [(False, ["Catan"]), (True, ["Catan", "Seafarers"])],
)
async def test_recommend_games_leaves_out_expansions_unless_asked(
    db_session: AsyncSession, include_expansions: bool, names: list[str]
) -> None:
    catan = await _add_game(db_session, "Catan")
    await _add_game(db_session, "Seafarers", is_expansion=True, base_game_id=catan.id)

    request = wanted(include_expansions=include_expansions)

    assert await _names(db_session, request) == names


async def test_recommend_games_returns_equal_matches_by_name_up_to_the_limit(
    db_session: AsyncSession,
) -> None:
    for name in ["Catan", "Azul", "Brass"]:
        await _add_game(db_session, name)

    assert await _names(db_session, wanted(), limit=2) == ["Azul", "Brass"]


async def test_recommend_games_counts_every_game_that_fits_past_the_limit(
    db_session: AsyncSession,
) -> None:
    for name in ["Catan", "Azul", "Brass"]:
        await _add_game(db_session, name, min_players=2, max_players=4)
    await _add_game(db_session, "Codenames", min_players=4, max_players=8)

    result = await recommend_games(db_session, wanted(players=2), limit=2)

    assert ([game.name for game in result.games], result.total) == (["Azul", "Brass"], 3)


async def test_recommend_games_drops_nothing_when_a_game_fits(db_session: AsyncSession) -> None:
    game = await _add_game(db_session, "Azul", genres=["Strategy"], max_play_time_minutes=45)

    result = await recommend_games(db_session, wanted(genres=["strategy"], max_play_time=60), LIMIT)

    assert result == Recommendations([game], relaxed=[], total=1)


async def test_recommend_games_drops_the_play_time_first_when_no_game_fits(
    db_session: AsyncSession,
) -> None:
    game = await _add_game(db_session, "Brass", genres=["Strategy"], max_play_time_minutes=120)
    await _add_game(db_session, "Codenames", genres=["Party"], max_play_time_minutes=15)

    result = await recommend_games(db_session, wanted(genres=["strategy"], max_play_time=60), LIMIT)

    assert result == Recommendations([game], relaxed=["max_play_time"], total=1)


async def test_recommend_games_drops_only_the_genres_next_keeping_the_play_time(
    db_session: AsyncSession,
) -> None:
    game = await _add_game(db_session, "Dixit", genres=["Party"], max_play_time_minutes=30)
    await _add_game(db_session, "Diplomacy", genres=["Negotiation"], max_play_time_minutes=360)

    result = await recommend_games(db_session, wanted(genres=["strategy"], max_play_time=60), LIMIT)

    # No strategy game at all, so the play time is asked for again with the genres dropped.
    assert result == Recommendations([game], relaxed=["genres"], total=1)


async def test_recommend_games_drops_both_when_dropping_either_finds_none(
    db_session: AsyncSession,
) -> None:
    game = await _add_game(db_session, "Codenames", genres=["Party"], max_play_time_minutes=120)

    result = await recommend_games(db_session, wanted(genres=["strategy"], max_play_time=60), LIMIT)

    assert result == Recommendations([game], relaxed=["max_play_time", "genres"], total=1)


async def test_recommend_games_drops_only_the_filters_asked_for(db_session: AsyncSession) -> None:
    game = await _add_game(db_session, "Codenames", genres=["Party"])

    result = await recommend_games(db_session, wanted(genres=["strategy"]), LIMIT)

    assert result == Recommendations([game], relaxed=["genres"], total=1)


async def test_recommend_games_says_only_the_filters_asked_for_were_dropped_when_none_fits(
    db_session: AsyncSession,
) -> None:
    await _add_game(db_session, "Codenames", genres=["Party"], min_players=4, max_players=8)

    result = await recommend_games(db_session, wanted(players=2, genres=["strategy"]), LIMIT)

    # The answer says what was dropped, so a play time never asked for isn't in it.
    assert result == Recommendations([], relaxed=["genres"], total=0)


async def test_recommend_games_never_drops_the_player_count_or_age(
    db_session: AsyncSession,
) -> None:
    await _add_game(
        db_session,
        "Brass",
        min_players=2,
        max_players=4,
        min_age=14,
        genres=["Strategy"],
        max_play_time_minutes=120,
    )
    request = wanted(players=6, youngest_age=8, genres=["party"], max_play_time=60)

    result = await recommend_games(db_session, request, LIMIT)

    assert result == Recommendations([], relaxed=["max_play_time", "genres"], total=0)


@pytest.mark.parametrize(
    ("asked", "names"),
    [
        ({"players": 3_000_000_000}, []),
        ({"players": -3_000_000_000}, []),
        ({"max_play_time": 3_000_000_000}, ["Catan"]),
        ({"youngest_age": 3_000_000_000}, ["Catan"]),
    ],
)
async def test_recommend_games_takes_a_number_past_the_column_range_without_an_error(
    db_session: AsyncSession, asked: dict[str, int], names: list[str]
) -> None:
    # The LLM writes the filter from the user's words, which can be any number.
    await _add_game(
        db_session, "Catan", min_players=3, max_players=4, max_play_time_minutes=90, min_age=10
    )

    assert await _names(db_session, wanted(**asked)) == names


async def test_library_genres_lists_each_genre_once_ignoring_case_alphabetically(
    db_session: AsyncSession,
) -> None:
    await _add_game(db_session, "Pandemic", genres=["Strategy", "Cooperative"])
    await _add_game(db_session, "Brass", genres=["strategy", "Economic"])
    await _add_game(db_session, "Unsorted")

    assert await library_genres(db_session) == ["Cooperative", "Economic", "Strategy"]


async def test_library_genres_returns_none_for_a_library_without_genres(
    db_session: AsyncSession,
) -> None:
    await _add_game(db_session, "Unsorted")

    assert await library_genres(db_session) == []
