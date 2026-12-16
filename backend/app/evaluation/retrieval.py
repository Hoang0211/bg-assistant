"""Runs each golden question through the search and scores its top results."""

from dataclasses import dataclass

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.db.models import Chunk, Game, Rulebook
from app.evaluation.metrics import (
    Place,
    found_parts,
    is_hit,
    ndcg,
    phrases_in_no_chunk,
    recall,
    reciprocal_rank,
)
from app.evaluation.questions import GoldenQuestion
from app.ingestion.embedder import Embedder
from app.retrieval.reranker import Reranker
from app.retrieval.search import search


@dataclass(frozen=True)
class Scores:
    hits: list[bool]  # whether each of the top results is a hit, best first
    recall: float
    reciprocal_rank: float
    ndcg: float


@dataclass(frozen=True)
class QuestionResult:
    question: GoldenQuestion
    places: list[Place]  # where each of the top results is printed, best first
    by_phrase: Scores  # a hit contains one of the answer's phrases
    by_page: Scores  # a hit covers an expected page
    parts_found: int  # how many of the answer's parts the top results find
    unmatched_phrases: list[str]  # the question's phrases no chunk in its game family contains


async def family_game_ids(session: AsyncSession, game_name: str) -> list[int]:
    """The ids of the named game's base game and all of that base game's expansions."""
    game_id, base_game_id = (
        await session.execute(select(Game.id, Game.base_game_id).where(Game.name == game_name))
    ).one()
    base_id = base_game_id or game_id
    ids = await session.scalars(
        select(Game.id)
        .where(or_(Game.id == base_id, Game.base_game_id == base_id))
        .order_by(Game.id)
    )
    return list(ids)


async def _chunks(session: AsyncSession, game_ids: list[int]) -> dict[int, tuple[Place, str]]:
    rows = await session.execute(
        select(Chunk.id, Rulebook.filename, Chunk.page_start, Chunk.page_end, Chunk.content)
        .join(Rulebook, Rulebook.id == Chunk.rulebook_id)
        .where(Chunk.game_id.in_(game_ids))
    )
    return {
        chunk_id: (Place(file, start, end), content) for chunk_id, file, start, end, content in rows
    }


async def evaluate_question(
    session: AsyncSession,
    embedder: Embedder,
    reranker: Reranker | None,
    settings: Settings,
    question: GoldenQuestion,
) -> QuestionResult:
    """Search the question's game family and score the results (the top `search_results`), by
    phrase and by page.

    By phrase, recall is the share of the answer's parts found, so a result that finds only one
    of two parts scores 0.5; by page, it's 1 if any result is a hit.
    """
    k = settings.search_results
    game_ids = await family_game_ids(session, question.game)
    chunks = await _chunks(session, game_ids)
    results = await search(session, embedder, reranker, settings, question.question, game_ids)
    top = [chunks[result.chunk_id] for result in results]

    found = [found_parts(content, question.phrases) for _, content in top]
    parts_found = len(set().union(*found))
    phrase_hits = [bool(parts) for parts in found]
    phrase_relevant = sum(
        bool(found_parts(content, question.phrases)) for _, content in chunks.values()
    )

    page_hits = [is_hit(place, question.expected) for place, _ in top]
    page_relevant = sum(is_hit(place, question.expected) for place, _ in chunks.values())

    return QuestionResult(
        question=question,
        places=[place for place, _ in top],
        by_phrase=Scores(
            hits=phrase_hits,
            recall=parts_found / len(question.phrases),
            reciprocal_rank=reciprocal_rank(phrase_hits),
            ndcg=ndcg(phrase_hits, phrase_relevant, k),
        ),
        by_page=Scores(
            hits=page_hits,
            recall=recall(page_hits),
            reciprocal_rank=reciprocal_rank(page_hits),
            ndcg=ndcg(page_hits, page_relevant, k),
        ),
        parts_found=parts_found,
        unmatched_phrases=phrases_in_no_chunk(
            [content for _, content in chunks.values()], question.phrases
        ),
    )
