"""The rules agent's tools: find the game a question is about, search its rulebooks, ask the user
when it can't tell, and offer a web search when the rulebook doesn't cover all of the question."""

import json
from collections import defaultdict
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.db.limits import fits_integer
from app.db.models import Chunk, Game, Rulebook, RulebookStatus
from app.ingestion.embedder import Embedder
from app.llm.base import Tool
from app.retrieval.hybrid import SearchResult, format_excerpt
from app.retrieval.reranker import Reranker
from app.retrieval.search import search


class FindGamesArgs(BaseModel):
    query: str = Field(description="The game's name as the user wrote it, e.g. 'catan'.")


FIND_GAMES = Tool(
    "find_games",
    "Find the games in the user's library whose name matches, each base game with its "
    "expansions, and whether each one's rulebook can be searched. Returns a JSON list, best "
    "match first; an empty list means no game in the library matches.",
    FindGamesArgs,
)


class RulebookState(StrEnum):
    """Whether a game's rules can be searched; the agent reads the value."""

    SEARCHABLE = "searchable"
    PROCESSING = "still being processed"
    INCOMPLETE = "not fully read"
    FAILED = "failed to process"
    NONE = "no searchable rulebook"


@dataclass(frozen=True)
class GameMatch:
    id: int
    name: str
    is_expansion: bool
    rulebook: RulebookState


@dataclass(frozen=True)
class GameFamily:
    """A base game with its expansions, or an expansion whose base game isn't in the library."""

    game: GameMatch
    expansions: list[GameMatch]


async def _rulebook_states(session: AsyncSession, game_ids: list[int]) -> dict[int, RulebookState]:
    """Each game's state, from its chunks and its rulebooks' statuses.

    Chunks decide "searchable", not the status: a rulebook being reindexed, or whose reindex
    failed, keeps its old chunks, and they're still searched. An incomplete rulebook has none.
    """
    searchable = set(
        await session.scalars(select(Chunk.game_id).where(Chunk.game_id.in_(game_ids)).distinct())
    )
    statuses: defaultdict[int, set[RulebookStatus]] = defaultdict(set)
    rows = await session.execute(
        select(Rulebook.game_id, Rulebook.status).where(Rulebook.game_id.in_(game_ids))
    )
    for game_id, status in rows:
        statuses[game_id].add(status)

    def state(game_id: int) -> RulebookState:
        if game_id in searchable:
            return RulebookState.SEARCHABLE
        if statuses[game_id] & {RulebookStatus.UPLOADED, RulebookStatus.PROCESSING}:
            return RulebookState.PROCESSING
        if RulebookStatus.INCOMPLETE in statuses[game_id]:
            return RulebookState.INCOMPLETE
        if RulebookStatus.FAILED in statuses[game_id]:
            return RulebookState.FAILED
        return RulebookState.NONE

    return {game_id: state(game_id) for game_id in game_ids}


async def find_games(session: AsyncSession, settings: Settings, query: str) -> list[GameFamily]:
    """The game families with a name like the query, best match first.

    A match on an expansion returns its base game's whole family, so the agent can ask which
    expansions are in play.
    """
    # Whichever way round scores higher: "salt" is in "Sea Salt & Paper", and "Catan" is in
    # "settlers of catan".
    score = func.greatest(
        func.word_similarity(query, Game.name), func.word_similarity(Game.name, query)
    )
    matches = await session.execute(
        select(func.coalesce(Game.base_game_id, Game.id))
        .where(score >= settings.game_match_threshold)
        # A name inside another scores the same ("catan junior" fully contains "Catan"), so the
        # whole name's similarity breaks the tie: the closest name comes first.
        .order_by(score.desc(), func.similarity(query, Game.name).desc(), Game.name, Game.id)
    )
    # dict.fromkeys keeps the first, best-scoring place of each family.
    family_ids = list(dict.fromkeys(family_id for (family_id,) in matches))
    family_ids = family_ids[: settings.game_candidates]

    games = list(
        await session.scalars(
            select(Game)
            .where(or_(Game.id.in_(family_ids), Game.base_game_id.in_(family_ids)))
            .order_by(Game.name, Game.id)
        )
    )
    states = await _rulebook_states(session, [game.id for game in games])

    def match(game: Game) -> GameMatch:
        return GameMatch(game.id, game.name, game.is_expansion, states[game.id])

    heads = {game.id: game for game in games if game.id in family_ids}
    return [
        GameFamily(
            match(heads[family_id]),
            [match(game) for game in games if game.base_game_id == family_id],
        )
        for family_id in family_ids
    ]


def _game_json(game: GameMatch) -> dict[str, Any]:
    return {"id": game.id, "name": game.name, "rulebook": game.rulebook.value}


def format_games(families: list[GameFamily]) -> str:
    """find_games' result as the agent reads it: JSON, so each id is next to its name."""
    games = []
    for family in families:
        kind = "base game"
        if family.game.is_expansion:
            kind = "expansion; its base game isn't in the library"
        games.append(
            {
                **_game_json(family.game),
                "kind": kind,
                "expansions": [_game_json(expansion) for expansion in family.expansions],
            }
        )
    return json.dumps(games, ensure_ascii=False)


class SearchRulesArgs(BaseModel):
    game_id: int = Field(description="The base game's id, from find_games.")
    expansion_ids: list[int] = Field(
        description="The ids of the expansions in play, from find_games; empty for none."
    )
    query: str = Field(description="What to look up, in the rulebook's own words if possible.")


SEARCH_RULES = Tool(
    "search_rules",
    "Search the rulebooks of a base game and the expansions in play for the rules about "
    "something. Returns the best excerpts, each headed by its game, section and pages in square "
    "brackets, or why there are none.",
    SearchRulesArgs,
)

# The tools that look something up, as opposed to asking the user: only these count toward the
# agent's rounds, and the chat shows each call while it runs.
LOOKUPS = [FIND_GAMES, SEARCH_RULES]


@dataclass(frozen=True)
class RulesSearch:
    text: str  # what the agent reads: the excerpts, or why there are none
    results: list[SearchResult]  # the excerpts' chunks, which the answer's citations point to


async def _scope_problem(
    session: AsyncSession, game_id: int, expansion_ids: list[int]
) -> str | None:
    """Why the agent's game and expansions can't be searched together, if they can't.

    The message goes back to the agent, which can fix its call, instead of stopping the chat.
    """
    # The LLM writes the ids, which can be any number: one past Postgres's `integer` can't be
    # any game's, and the database would refuse to look it up.
    game = await session.get(Game, game_id) if fits_integer(game_id) else None
    if game is None:
        return f"There's no game {game_id} in the library. Call find_games for the ids."
    if game.base_game_id is not None:
        return (
            f"{game.name} is an expansion of game {game.base_game_id}: pass that as game_id, "
            f"and {game.id} in expansion_ids."
        )
    possible = [expansion_id for expansion_id in expansion_ids if fits_integer(expansion_id)]
    found = set(
        await session.scalars(
            select(Game.id).where(Game.id.in_(possible), Game.base_game_id == game_id)
        )
    )
    if wrong := sorted(set(expansion_ids) - found):
        listed = ", ".join(str(expansion_id) for expansion_id in wrong)
        return (
            f"{listed} aren't expansions of {game.name}. Call find_games for its expansions' ids."
        )
    return None


async def search_rules(
    session: AsyncSession,
    embedder: Embedder,
    reranker: Reranker | None,
    settings: Settings,
    game_id: int,
    expansion_ids: list[int],
    query: str,
) -> RulesSearch:
    """The best excerpts from the rulebooks of a base game and the chosen expansions only."""
    if problem := await _scope_problem(session, game_id, expansion_ids):
        return RulesSearch(problem, [])
    game_ids = [game_id, *expansion_ids]
    results = await search(session, embedder, reranker, settings, query, game_ids)
    if not results:
        return RulesSearch("None of these games has a searchable rulebook.", [])
    return RulesSearch("\n\n".join(format_excerpt(result) for result in results), results)


class AskUserArgs(BaseModel):
    question: str = Field(description="A short question, e.g. 'Which expansions are in play?'")
    options: list[str] = Field(
        description="Short answers to pick from, such as the names find_games matched; empty "
        "when there's nothing to list. The user can always type their own answer instead."
    )
    multiple: bool = Field(
        description="True when the user may pick several options, such as the expansions in play."
    )


ASK_USER = Tool(
    "ask_user",
    "Ask the user a question and wait for the answer. Use it only when you can't answer without "
    "it: which game they mean when several match, or which expansions are in play.",
    AskUserArgs,
)


class OfferWebSearchArgs(BaseModel):
    query: str = Field(
        description="What the rulebook didn't answer, with the game's name, e.g. 'Catan can the "
        "robber be moved onto the desert'."
    )


OFFER_WEB_SEARCH = Tool(
    "offer_web_search",
    "Offer to search the web, only when the rulebook's excerpts don't answer a question about the "
    "game, its rules or its components, or part of it, and you've told the user what's missing. "
    "The user decides; if they agree, the web answer is written for you.",
    OfferWebSearchArgs,
)
