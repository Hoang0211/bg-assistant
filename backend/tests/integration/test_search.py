import math

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.db.models import EMBEDDING_DIMENSION, Chunk, ChunkType, Game, Rulebook
from app.ingestion.embedder import FakeEmbedder
from app.retrieval.search import search
from tests.helpers import RecordingReranker, add_game

EMBEDDER = FakeEmbedder()
QUERY = "ships"


def _settings(**changes: int) -> Settings:
    """The test settings with full-text search off, so hybrid search ranks by distance alone."""
    return get_settings().model_copy(update={"full_text_candidates": 0, **changes})


def _away_from_query(weight: float) -> list[float]:
    """A unit vector that moves further from the query's as the weight grows."""
    query = EMBEDDER.embed_query(QUERY)
    last = EMBEDDING_DIMENSION - 1
    vector = [value + (weight if index == last else 0.0) for index, value in enumerate(query)]
    length = math.sqrt(sum(value * value for value in vector))
    return [value / length for value in vector]


async def _add_ranked_chunks(db_session: AsyncSession, game: Game) -> list[Chunk]:
    """Chunks "a" to "d", which hybrid search ranks in that order."""
    rulebook = Rulebook(
        game_id=game.id,
        filename="rules.pdf",
        storage_path="rules.pdf",
        page_count=1,
        sha256="0" * 64,
    )
    db_session.add(rulebook)
    await db_session.flush()
    chunks = [
        Chunk(
            rulebook_id=rulebook.id,
            game_id=game.id,
            section_path="Rules",
            chunk_type=ChunkType.SECTION,
            page_start=1,
            page_end=1,
            content=content,
            embedding=_away_from_query(weight),
        )
        for content, weight in [("a", 0.0), ("b", 0.5), ("c", 1.0), ("d", 2.0)]
    ]
    db_session.add_all(chunks)
    await db_session.flush()
    return chunks


async def test_search_without_a_reranker_returns_hybrid_searchs_top_results(
    db_session: AsyncSession,
) -> None:
    game = await add_game(db_session, "Catan")
    a, b, _, _ = await _add_ranked_chunks(db_session, game)

    results = await search(
        db_session, EMBEDDER, None, _settings(search_results=2), QUERY, [game.id]
    )

    assert [result.chunk_id for result in results] == [a.id, b.id]


async def test_search_reorders_hybrid_searchs_top_candidates_by_the_rerankers_scores(
    db_session: AsyncSession,
) -> None:
    game = await add_game(db_session, "Catan")
    _, b, c, _ = await _add_ranked_chunks(db_session, game)
    # "d" would score best, but it's outside hybrid search's top 3.
    reranker = RecordingReranker({"a": 0.1, "b": 0.5, "c": 0.9, "d": 1.0})
    settings = _settings(rerank_candidates=3, search_results=2)

    results = await search(db_session, EMBEDDER, reranker, settings, QUERY, [game.id])

    assert [result.chunk_id for result in results] == [c.id, b.id]
    assert reranker.calls == [(QUERY, ["a", "b", "c"])]


async def test_search_keeps_hybrid_searchs_order_for_equal_scores(
    db_session: AsyncSession,
) -> None:
    game = await add_game(db_session, "Catan")
    a, b, _, _ = await _add_ranked_chunks(db_session, game)
    settings = _settings(rerank_candidates=4, search_results=2)

    results = await search(db_session, EMBEDDER, RecordingReranker(), settings, QUERY, [game.id])

    assert [result.chunk_id for result in results] == [a.id, b.id]


async def test_search_returns_nothing_without_candidates_and_skips_the_reranker(
    db_session: AsyncSession,
) -> None:
    game = await add_game(db_session, "Catan")
    reranker = RecordingReranker()

    results = await search(db_session, EMBEDDER, reranker, _settings(), QUERY, [game.id])

    assert results == []
    assert reranker.calls == []
