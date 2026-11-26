"""Recommendations from the library: the games that fit what the user asked for, with no RAG."""

import re
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, Field
from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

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

    def has_criteria(self) -> bool:
        """Whether anything was asked for; with nothing, chat asks before recommending."""
        return (
            self.players is not None
            or self.max_play_time is not None
            or self.youngest_age is not None
            or bool(self.genres)
            or bool(self.mood)
        )


# The filters dropped to find a game, in the order they're dropped, with their "not said" value.
RelaxedFilter = Literal["max_play_time", "genres"]
_RELAXATIONS: list[tuple[RelaxedFilter, Any]] = [("max_play_time", None), ("genres", [])]


@dataclass(frozen=True)
class Recommendations:
    games: list[Game]  # best first
    relaxed: list[RelaxedFilter]  # the filters dropped to find any, so the answer can say so


def _query(wanted: RecommendationFilter, limit: int) -> Select[Game]:
    """The games that fit every filter given, best first.

    A filter matches only games whose value for it is known: a game with no player count can't
    be recommended for 5 players. Mood words only rank the games, so they never leave none.
    """
    statement = select(Game)
    if not wanted.include_expansions:
        statement = statement.where(Game.is_expansion.is_(False))
    if wanted.players is not None:
        statement = statement.where(
            Game.min_players <= wanted.players, Game.max_players >= wanted.players
        )
    if wanted.max_play_time is not None:
        # The game's longest time, so "under an hour" leaves out a game of 60 to 120 minutes.
        statement = statement.where(Game.max_play_time_minutes <= wanted.max_play_time)
    if wanted.youngest_age is not None:
        statement = statement.where(Game.min_age <= wanted.youngest_age)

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


async def recommend_games(
    session: AsyncSession, wanted: RecommendationFilter, limit: int
) -> Recommendations:
    """Up to `limit` games that fit the request, best first.

    When none fit, the play time filter is dropped, then the genres, until some do; the ones
    dropped are listed, so the answer can say what it left out. Player count and age are never
    dropped: a game that can't seat everyone, or is too old for someone, is no recommendation.
    """
    relaxed: list[RelaxedFilter] = []
    games = list(await session.scalars(_query(wanted, limit)))
    for name, not_said in _RELAXATIONS:
        if games:
            break
        if getattr(wanted, name) == not_said:
            continue  # not asked for, so nothing to drop
        wanted = wanted.model_copy(update={name: not_said})
        relaxed.append(name)
        games = list(await session.scalars(_query(wanted, limit)))
    return Recommendations(games, relaxed)
