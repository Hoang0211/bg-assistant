"""Recommendations from the library: the games that fit what the user asked for, with no RAG."""

import re
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, Field
from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.limits import clamp_integer
from app.db.models import Game


class RecommendationFilter(BaseModel):
    """What the user asked for, read from the conversation by the LLM.

    Every field is required, with null or an empty list for "not said": OpenAI's strict mode
    accepts no other defaults.
    """

    players: int | None = Field(description="How many people will play; null if not said.")
    max_play_time: int | None = Field(
        description="The longest the game may take, in minutes; null if not said."
    )
    youngest_age: int | None = Field(
        description="The age of the youngest player, in years; null if not said."
    )
    genres: list[str] = Field(
        description="Genres asked for, any of which will do (e.g. 'cooperative'); empty if none."
    )
    mood: list[str] = Field(
        description="Other words for what the game should be like (e.g. 'trading', 'relaxing'); "
        "empty if none."
    )
    include_expansions: bool = Field(description="True only if the user asks for expansions too.")


# The filters that may be dropped to find a game, with their "not said" value, and the drops tried
# in turn: one at a time, so a filter is kept whenever dropping the other alone finds games, then
# both.
RelaxedFilter = Literal["max_play_time", "genres"]
_NOT_SAID: dict[RelaxedFilter, Any] = {"max_play_time": None, "genres": []}
_RELAXATIONS: list[tuple[RelaxedFilter, ...]] = [
    ("max_play_time",),
    ("genres",),
    ("max_play_time", "genres"),
]


@dataclass(frozen=True)
class Recommendations:
    games: list[Game]  # best first
    relaxed: list[RelaxedFilter]  # the filters dropped to find any, so the answer can say so
    # How many games fit, past the limit too: games that fit equally are cut by name, so the
    # answer says how many more there are and the user can narrow the request.
    total: int


def _query(wanted: RecommendationFilter, limit: int) -> Select[Game]:
    """The games that fit every filter given, best first.

    A filter matches only games whose value for it is known: a game with no player count can't
    be recommended for 5 players. Mood words only rank the games, so they never leave none.
    """
    statement = select(Game)
    if not wanted.include_expansions:
        statement = statement.where(Game.is_expansion.is_(False))
    # Clamped to the columns' range: the LLM writes these from the user's words, which can be
    # any number, and Postgres refuses to compare an `integer` with one past its range.
    if wanted.players is not None:
        players = clamp_integer(wanted.players)
        statement = statement.where(Game.min_players <= players, Game.max_players >= players)
    if wanted.max_play_time is not None:
        # The game's longest time, so "under an hour" leaves out a game of 60 to 120 minutes.
        statement = statement.where(
            Game.max_play_time_minutes <= clamp_integer(wanted.max_play_time)
        )
    if wanted.youngest_age is not None:
        statement = statement.where(Game.min_age <= clamp_integer(wanted.youngest_age))

    order_by = []
    if wanted.genres:
        # How many of the asked genres the game has, ignoring case: the LLM may write
        # "strategy" for a stored "Strategy".
        genre = func.unnest(Game.genres).table_valued("genre").render_derived()
        matched = (
            select(func.count())
            .select_from(genre)
            .where(func.lower(genre.c.genre).in_([name.lower() for name in wanted.genres]))
            .scalar_subquery()
        )
        statement = statement.where(matched > 0)
        order_by.append(matched.desc())
    if words := re.findall(r"\w+", " ".join(wanted.mood)):
        # "or" between the words, as in full-text search over the chunks.
        tsquery = func.websearch_to_tsquery("english", " or ".join(words))
        description = func.to_tsvector("english", func.coalesce(Game.description, ""))
        order_by.append(func.ts_rank(description, tsquery).desc())
    return statement.order_by(*order_by, Game.name, Game.id).limit(limit)


async def _count(session: AsyncSession, statement: Select[Game]) -> int:
    every_game = statement.limit(None).subquery()
    return await session.scalar(select(func.count()).select_from(every_game)) or 0


async def recommend_games(
    session: AsyncSession, wanted: RecommendationFilter, limit: int
) -> Recommendations:
    """Up to `limit` games that fit the request, best first.

    When none fit, the play time filter is dropped; if still none, the genres instead, with the
    play time back; then both. The ones dropped are listed, so the answer can say what it left
    out. Player count and age are never dropped: a game that can't seat everyone, or is too old
    for someone, is no recommendation.
    """
    relaxed: list[RelaxedFilter] = []
    tried = wanted
    games = list(await session.scalars(_query(tried, limit)))
    for names in _RELAXATIONS:
        if games:
            break
        if any(getattr(wanted, name) == _NOT_SAID[name] for name in names):
            continue  # one wasn't asked for: dropping it changes nothing an earlier try didn't
        relaxed = list(names)
        tried = wanted.model_copy(update={name: _NOT_SAID[name] for name in names})
        games = list(await session.scalars(_query(tried, limit)))
    return Recommendations(games, relaxed, await _count(session, _query(tried, limit)))


async def library_genres(session: AsyncSession) -> list[str]:
    """Every genre in the library, once each ignoring case, in alphabetical order.

    The recommendation request is read with this list, so "co-op" comes back as the library's
    "Cooperative" and matches it.
    """
    spellings = await session.scalars(select(func.unnest(Game.genres)).distinct())
    genres: dict[str, str] = {}
    for genre in sorted(spellings):
        genres.setdefault(genre.lower(), genre)
    return sorted(genres.values(), key=str.lower)
