import asyncio
import logging
import time
from dataclasses import asdict
from functools import partial
from pathlib import Path

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import Chunk, Rulebook, RulebookStatus
from app.ingestion.chunker import ChunkLimits, TextChunk, chunk_elements
from app.ingestion.elements import Element
from app.ingestion.embedder import Embedder
from app.ingestion.markdown_elements import empty_pages, is_whole
from app.ingestion.parsers import RulebookParser, UnreadPagesError
from app.ingestion.quality import build_report

logger = logging.getLogger(__name__)


def _chunk_and_embed(
    elements: list[Element], embedder: Embedder
) -> tuple[list[TextChunk], list[list[float]]]:
    settings = get_settings()
    limits = ChunkLimits(
        min_tokens=settings.chunk_min_tokens,
        target_tokens=settings.chunk_target_tokens,
        max_tokens=settings.chunk_max_tokens,
        overlap_tokens=settings.chunk_overlap_tokens,
        table_intro_tokens=settings.chunk_table_intro_tokens,
    )
    chunks = chunk_elements(elements, embedder.count_tokens, limits)
    vectors = embedder.embed_documents([chunk.content for chunk in chunks])
    return chunks, vectors


async def mark_stopped(session: AsyncSession, rulebook_id: int, error: Exception) -> None:
    """Mark a rulebook whose ingestion stopped with `error`: incomplete while pages are unread,
    with no chunks, since only a whole text is searched; failed when only indexing failed.

    The error is kept to show, unless it only says pages are unread: each page's own reason is
    with it already.
    """
    row = (
        await session.execute(
            select(Rulebook.markdown, Rulebook.page_count).where(Rulebook.id == rulebook_id)
        )
    ).first()
    if row is None:
        return
    whole = is_whole(row.markdown, row.page_count)
    if not whole:
        await session.execute(delete(Chunk).where(Chunk.rulebook_id == rulebook_id))
    await session.execute(
        update(Rulebook)
        .where(Rulebook.id == rulebook_id)
        .values(
            status=RulebookStatus.FAILED if whole else RulebookStatus.INCOMPLETE,
            error=None if isinstance(error, UnreadPagesError) else str(error),
        )
    )
    await session.commit()


class _RulebookDeletedError(Exception):
    """The rulebook was deleted while it was ingested, so the rest of the job is skipped."""


async def _save_markdown(
    session: AsyncSession, rulebook_id: int, markdown: str, page_errors: dict[int, str]
) -> None:
    # An UPDATE, not the loaded rulebook, so a deleted rulebook matches no row instead of
    # failing the commit; the parse then stops, so no more pages are paid for.
    saved = await session.scalar(
        update(Rulebook)
        .where(Rulebook.id == rulebook_id)
        .values(
            markdown=markdown,
            page_errors={str(page): reason for page, reason in page_errors.items()},
        )
        .returning(Rulebook.id)
    )
    await session.commit()
    if saved is None:
        raise _RulebookDeletedError


async def ingest_rulebook(
    session: AsyncSession,
    rulebook_id: int,
    upload_dir: Path,
    parser: RulebookParser,
    embedder: Embedder,
    reparse: bool = False,
) -> None:
    """Parse, chunk and embed a rulebook, replacing its chunks; an error marks it as stopped
    (see `mark_stopped`).

    Markdown the parser writes is stored in its own commit each time it saves, so a later failure
    doesn't lose what it cost; a parse that saves none leaves the stored copy as it is. A
    rulebook deleted meanwhile stops the parse at its next save and is skipped. With `reparse`,
    its text, page errors and chunks are cleared first, so every page is read again.
    """
    rulebook = await session.get(Rulebook, rulebook_id)
    if rulebook is None:
        logger.info("rulebook %d was deleted before it was ingested", rulebook_id)
        return

    logger.info(
        "ingesting rulebook %d (%s, %d pages)",
        rulebook_id,
        rulebook.filename,
        rulebook.page_count,
    )
    start = time.perf_counter()
    rulebook.status = RulebookStatus.PROCESSING
    rulebook.error = None
    if reparse:
        rulebook.markdown = empty_pages(rulebook.page_count)
        rulebook.page_errors = {}
        await session.execute(delete(Chunk).where(Chunk.rulebook_id == rulebook_id))
    await session.commit()

    try:
        elements = await parser.parse(
            upload_dir / rulebook.storage_path,
            rulebook.page_count,
            rulebook.markdown,
            {int(page): reason for page, reason in rulebook.page_errors.items()},
            partial(_save_markdown, session, rulebook_id),
        )

        chunks, vectors = await asyncio.to_thread(_chunk_and_embed, elements, embedder)
        report = build_report(elements, len(chunks), rulebook.page_count)
        # Lock the rulebook until the commit, so a move waits and another ingestion of it can't
        # write its chunks at the same time; and read its game now, not from before the parse.
        game_id = await session.scalar(
            select(Rulebook.game_id).where(Rulebook.id == rulebook_id).with_for_update()
        )
        if game_id is None:
            raise _RulebookDeletedError

        await session.execute(delete(Chunk).where(Chunk.rulebook_id == rulebook_id))
        session.add_all(
            Chunk(
                rulebook_id=rulebook_id,
                game_id=game_id,
                section_path=chunk.section_path,
                chunk_type=chunk.chunk_type,
                page_start=chunk.page_start,
                page_end=chunk.page_end,
                content=chunk.content,
                embedding=vector,
            )
            for chunk, vector in zip(chunks, vectors, strict=True)
        )
        rulebook.parse_report = asdict(report)
        rulebook.status = RulebookStatus.READY
        await session.commit()
        logger.info(
            "rulebook %d ready: %d chunks in %.0f s",
            rulebook_id,
            len(chunks),
            time.perf_counter() - start,
        )
    except _RulebookDeletedError:
        # Not a failure, and there's no row left to mark.
        await session.rollback()
        logger.info("rulebook %d was deleted while it was ingested", rulebook_id)
    except Exception as error:
        if isinstance(error, UnreadPagesError):
            logger.info("rulebook %d is incomplete: %s", rulebook_id, error)
        else:
            logger.exception("ingesting rulebook %d failed", rulebook_id)
        # After a rollback the loaded rulebook is expired, and reading it would need a lazy
        # load, so the failure is saved with an UPDATE instead.
        await session.rollback()
        await mark_stopped(session, rulebook_id, error)
