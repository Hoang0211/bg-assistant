"""The search chat and the evals use: hybrid search, reranked when a reranker is given."""

import asyncio

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.ingestion.embedder import Embedder
from app.retrieval.hybrid import SearchResult, hybrid_search
from app.retrieval.reranker import Reranker


async def search(
    session: AsyncSession,
    embedder: Embedder,
    reranker: Reranker | None,
    settings: Settings,
    query: str,
    game_ids: list[int],
) -> list[SearchResult]:
    """The given games' chunks that best answer the query, best first: the top `search_results`.

    With a reranker, hybrid search's top `rerank_candidates` are reordered by its scores first,
    so a chunk hybrid search ranks just below the top can still make it.
    """
    if reranker is None:
        return await hybrid_search(
            session, embedder, settings, query, game_ids, settings.search_results
        )
    candidates = await hybrid_search(
        session, embedder, settings, query, game_ids, settings.rerank_candidates
    )
    if not candidates:
        return []
    # Scoring runs the model, so it's kept off the event loop.
    scores = await asyncio.to_thread(
        reranker.score, query, [candidate.content for candidate in candidates]
    )
    # sorted() is stable, so equal scores keep hybrid search's order.
    ranked = sorted(zip(scores, candidates, strict=True), key=lambda pair: pair[0], reverse=True)
    return [candidate for _, candidate in ranked[: settings.search_results]]


def describe_search(settings: Settings) -> str:
    """How a search picks its chunks, for the eval reports."""
    if not settings.rerank:
        return f"hybrid search's top {settings.search_results}"
    return (
        f"hybrid search's top {settings.rerank_candidates}, reranked by"
        f" {settings.reranker_model}, then the top {settings.search_results}"
    )
