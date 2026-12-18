import logging
from pathlib import Path

import pymupdf
import pytest
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import get_settings
from app.db.models import Chunk, ChunkType, Game, Rulebook, RulebookStatus
from app.ingestion.elements import Element, ElementKind
from app.ingestion.embedder import FakeEmbedder
from app.ingestion.llm_parser import SaveMarkdown
from app.ingestion.markdown_elements import empty_pages
from app.ingestion.parsers import FakeParser, LlmParser, UnreadPagesError
from app.ingestion.pipeline import ingest_rulebook
from app.llm.base import Completion, Usage
from app.llm.fake import FakeLLMProvider
from tests.helpers import DeletingParser, FailingParser, add_text_page

RULE = (
    "Players take turns in clockwise order. "
    "On your turn, roll the dice, collect resources, then trade with others and build."
)
ELEMENTS = [Element(ElementKind.HEADING, "Setup", 1), Element(ElementKind.PARAGRAPH, RULE, 1)]
PAGE_2_UNREAD = f"<!-- page 1 -->\n\n# Setup\n\n{RULE}\n\n<!-- page 2 -->\n"
MARKDOWN = f"{PAGE_2_UNREAD}\n<!-- blank -->\n"
# Page 0 breaks the chunks' page_start >= 1 check, so saving them fails.
BAD_ELEMENTS = [Element(ElementKind.PARAGRAPH, "Each player takes five cards.", 0)]


async def _add_rulebook(
    db_session: AsyncSession,
    tmp_path: Path,
    markdown: str | None = None,
    page_errors: dict[str, str] | None = None,
) -> Rulebook:
    doc = pymupdf.open()  # type: ignore[no-untyped-call]
    add_text_page(doc, "Setup", [RULE])
    doc.new_page()
    doc.save(tmp_path / "rules.pdf")  # type: ignore[no-untyped-call]

    game = Game(name="Catan")
    db_session.add(game)
    await db_session.flush()
    rulebook = Rulebook(
        game_id=game.id,
        filename="rules.pdf",
        storage_path="rules.pdf",
        page_count=2,
        sha256="a" * 64,
        markdown=markdown,
        page_errors=page_errors or {},
    )
    db_session.add(rulebook)
    await db_session.commit()
    return rulebook


async def test_ingest_rulebook_stores_the_chunks_and_the_report(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)

    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())

    await db_session.refresh(rulebook)
    [chunk] = (await db_session.scalars(select(Chunk))).all()

    assert rulebook.status == RulebookStatus.READY
    assert rulebook.parse_report == {"chunk_count": 1, "empty_pages": [2]}
    assert (chunk.game_id, chunk.section_path, chunk.chunk_type) == (
        rulebook.game_id,
        "Setup",
        ChunkType.SECTION,
    )
    assert (chunk.page_start, chunk.page_end, chunk.content) == (1, 1, f"Setup\n\n{RULE}")
    assert list(chunk.embedding) == pytest.approx(
        FakeEmbedder().embed_query(chunk.content), abs=1e-6
    )


async def test_ingest_rulebook_logs_its_progress(
    db_session: AsyncSession, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)
    caplog.set_level(logging.INFO, logger="app.ingestion.pipeline")

    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())

    messages = [record.getMessage() for record in caplog.records]
    assert messages[0] == f"ingesting rulebook {rulebook.id} (rules.pdf, 2 pages)"
    assert messages[1].startswith(f"rulebook {rulebook.id} ready: 1 chunks in ")
    assert len(messages) == 2


async def test_ingest_rulebook_replaces_the_old_chunks(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)
    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())
    new_elements = [
        Element(ElementKind.HEADING, "Setup", 1),
        Element(ElementKind.PARAGRAPH, "Each player takes five cards.", 1),
    ]

    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, FakeParser(new_elements), FakeEmbedder()
    )

    contents = (await db_session.scalars(select(Chunk.content))).all()
    assert contents == ["Setup\n\nEach player takes five cards."]


async def test_ingest_rulebook_gives_the_chunks_the_rulebooks_current_game(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)
    other_game = Game(name="Other game")
    db_session.add(other_game)
    await db_session.flush()
    # Moved behind the session's back, like a PATCH during the parse: the loaded rulebook
    # still has its old game.
    await db_session.execute(
        update(Rulebook).where(Rulebook.id == rulebook.id).values(game_id=other_game.id),
        execution_options={"synchronize_session": False},
    )

    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())

    assert await db_session.scalar(select(Rulebook.status)) == RulebookStatus.READY
    assert list(await db_session.scalars(select(Chunk.game_id))) == [other_game.id]


async def test_ingest_rulebook_merges_sections_under_the_chunk_minimum(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)
    elements = [
        Element(ElementKind.HEADING, "Setup", 1),
        Element(ElementKind.PARAGRAPH, "Roll the dice.", 1),
        Element(ElementKind.HEADING, "Scoring", 1),
        Element(ElementKind.PARAGRAPH, "The most points wins.", 1),
    ]

    # Each section is a few tokens, under the chunk_min_tokens setting of 20.
    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(elements), FakeEmbedder())

    paths = (await db_session.scalars(select(Chunk.section_path).order_by(Chunk.id))).all()
    assert paths == ["Setup"]


async def test_ingest_rulebook_stores_the_markdown_the_parser_saves(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)

    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS, MARKDOWN), FakeEmbedder()
    )

    await db_session.refresh(rulebook)
    assert rulebook.markdown == MARKDOWN


async def test_ingest_rulebook_gives_the_parser_the_stored_markdown(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, markdown=MARKDOWN)
    parser = FakeParser(ELEMENTS)

    await ingest_rulebook(db_session, rulebook.id, tmp_path, parser, FakeEmbedder())

    assert parser.calls == [(tmp_path / "rules.pdf", MARKDOWN)]


async def test_ingest_rulebook_stores_the_page_errors_of_pages_left_unread(
    db_session: AsyncSession, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)
    cut_off = Completion("", complete=False, usage=Usage(0, 0, 0, 0))
    llm = FakeLLMProvider([f"# Setup\n\n{RULE}", cut_off])
    caplog.set_level(logging.INFO, logger="app.ingestion.pipeline")

    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, LlmParser(get_settings(), llm), FakeEmbedder()
    )

    await db_session.refresh(rulebook)
    cap = get_settings().parser_max_output_tokens
    assert (rulebook.status, rulebook.error, rulebook.markdown) == (
        RulebookStatus.INCOMPLETE,
        None,  # each page's reason says why already
        PAGE_2_UNREAD,
    )
    assert rulebook.page_errors == {"2": f"the reply was cut off at {cap} output tokens"}
    # Logged as a state, not as a failure with a traceback.
    assert caplog.records[-1].getMessage() == (
        f"rulebook {rulebook.id} is incomplete: pages [2] couldn't be read"
    )
    assert caplog.records[-1].levelno == logging.INFO


async def test_ingest_rulebook_clears_a_pages_stored_reason_once_it_reads_the_page(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(
        db_session, tmp_path, PAGE_2_UNREAD, page_errors={"2": "an old reason"}
    )
    llm = FakeLLMProvider([""])

    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, LlmParser(get_settings(), llm), FakeEmbedder()
    )

    await db_session.refresh(rulebook)
    assert (rulebook.status, rulebook.markdown) == (RulebookStatus.READY, MARKDOWN)
    assert rulebook.page_errors == {}


class _ChunkCountingParser:
    """Counts the chunks in the database as its parse starts, then parses with FakeParser."""

    def __init__(self, sessionmaker: async_sessionmaker[AsyncSession]) -> None:
        self._sessionmaker = sessionmaker
        self.parser = FakeParser(ELEMENTS)
        self.chunk_counts: list[int] = []

    async def parse(
        self,
        path: Path,
        page_count: int,
        markdown: str | None,
        page_errors: dict[int, str],
        save: SaveMarkdown,
    ) -> list[Element]:
        async with self._sessionmaker() as session:
            self.chunk_counts.append(await session.scalar(select(func.count(Chunk.id))) or 0)
        return await self.parser.parse(path, page_count, markdown, page_errors, save)


async def test_ingest_rulebook_with_reparse_clears_the_text_errors_and_chunks_before_the_parse(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession], tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, MARKDOWN, page_errors={"2": "old"})
    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())
    parser = _ChunkCountingParser(sessionmaker)

    await ingest_rulebook(db_session, rulebook.id, tmp_path, parser, FakeEmbedder(), reparse=True)

    # Searched no more while the pages are read again.
    assert parser.chunk_counts == [0]
    assert parser.parser.calls == [(tmp_path / "rules.pdf", empty_pages(2))]
    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.page_errors) == (empty_pages(2), {})


async def test_ingest_rulebook_keeps_the_stored_markdown_when_the_parser_saves_none(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, markdown=MARKDOWN)

    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())

    await db_session.refresh(rulebook)
    assert rulebook.markdown == MARKDOWN


@pytest.mark.parametrize(
    ("markdown", "error", "status", "message"),
    [
        (None, RuntimeError("no key"), RulebookStatus.INCOMPLETE, "no key"),
        (PAGE_2_UNREAD, RuntimeError("no key"), RulebookStatus.INCOMPLETE, "no key"),
        (PAGE_2_UNREAD, UnreadPagesError([2]), RulebookStatus.INCOMPLETE, None),
        (
            MARKDOWN,
            RuntimeError("the database dropped"),
            RulebookStatus.FAILED,
            "the database dropped",
        ),
    ],
    ids=["nothing read", "a page unread", "pages left unread", "every page read"],
)
async def test_ingest_rulebook_that_stops_is_incomplete_while_a_page_is_unread_else_failed(
    db_session: AsyncSession,
    tmp_path: Path,
    markdown: str | None,
    error: Exception,
    status: RulebookStatus,
    message: str | None,
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, markdown)

    await ingest_rulebook(db_session, rulebook.id, tmp_path, FailingParser(error), FakeEmbedder())

    await db_session.refresh(rulebook)
    assert (rulebook.status, rulebook.error) == (status, message)


async def test_ingest_rulebook_that_ends_incomplete_deletes_the_chunks(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, MARKDOWN)
    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())
    # Page 2 emptied behind the pipeline's back: no request does that for a ready rulebook
    # without deleting the chunks itself, so this checks the pipeline's own rule.
    await db_session.execute(
        update(Rulebook).where(Rulebook.id == rulebook.id).values(markdown=PAGE_2_UNREAD),
        execution_options={"synchronize_session": False},
    )

    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, FailingParser(UnreadPagesError([2])), FakeEmbedder()
    )

    assert await db_session.scalar(select(Rulebook.status)) == RulebookStatus.INCOMPLETE
    assert (await db_session.scalars(select(Chunk))).all() == []


async def test_ingest_rulebook_keeps_the_old_chunks_when_saving_fails(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, MARKDOWN)
    await ingest_rulebook(db_session, rulebook.id, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())

    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, FakeParser(BAD_ELEMENTS), FakeEmbedder()
    )

    await db_session.refresh(rulebook)
    contents = (await db_session.scalars(select(Chunk.content))).all()
    assert rulebook.status == RulebookStatus.FAILED
    assert rulebook.parse_report == {"chunk_count": 1, "empty_pages": [2]}
    assert contents == [f"Setup\n\n{RULE}"]


async def test_ingest_rulebook_keeps_the_saved_markdown_when_storing_the_chunks_fails(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)

    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, FakeParser(BAD_ELEMENTS, MARKDOWN), FakeEmbedder()
    )

    await db_session.refresh(rulebook)
    assert (rulebook.status, rulebook.markdown) == (RulebookStatus.FAILED, MARKDOWN)


async def test_ingest_rulebook_reads_only_the_pages_a_stopped_parse_left_unread(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)
    stopped = FakeLLMProvider([f"# Setup\n\n{RULE}", RuntimeError("the connection dropped")])
    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, LlmParser(get_settings(), stopped), FakeEmbedder()
    )
    await db_session.refresh(rulebook)
    assert (rulebook.status, rulebook.markdown) == (RulebookStatus.INCOMPLETE, PAGE_2_UNREAD)

    resumed = FakeLLMProvider([""])  # the second page is blank
    await ingest_rulebook(
        db_session, rulebook.id, tmp_path, LlmParser(get_settings(), resumed), FakeEmbedder()
    )

    await db_session.refresh(rulebook)
    assert (rulebook.status, rulebook.markdown) == (RulebookStatus.READY, MARKDOWN)
    assert len(resumed.calls) == 1  # page 1 isn't paid for again


async def test_ingest_rulebook_skips_a_deleted_rulebook(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path)
    await db_session.delete(rulebook)
    await db_session.commit()
    parser = FakeParser(ELEMENTS)

    await ingest_rulebook(db_session, rulebook.id, tmp_path, parser, FakeEmbedder())

    assert parser.calls == []


# Saving nothing, the deletion is found when the chunks are about to be stored; saving Markdown,
# it's found by the save.
@pytest.mark.parametrize("new_markdown", [None, MARKDOWN], ids=["saving nothing", "saving"])
async def test_ingest_rulebook_skips_a_rulebook_deleted_while_it_is_parsed(
    db_session: AsyncSession,
    sessionmaker: async_sessionmaker[AsyncSession],
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    new_markdown: str | None,
) -> None:
    rulebook_id = (await _add_rulebook(db_session, tmp_path)).id
    caplog.set_level(logging.INFO, logger="app.ingestion.pipeline")
    parser = DeletingParser(sessionmaker, rulebook_id, FakeParser(ELEMENTS, new_markdown))

    await ingest_rulebook(db_session, rulebook_id, tmp_path, parser, FakeEmbedder())

    # Logged as skipped, not as a failure.
    assert [record.getMessage() for record in caplog.records] == [
        f"ingesting rulebook {rulebook_id} (rules.pdf, 2 pages)",
        f"rulebook {rulebook_id} was deleted while it was ingested",
    ]
    assert (await db_session.scalars(select(Chunk))).all() == []


async def test_ingest_rulebook_stops_the_parse_at_the_next_page_of_a_deleted_rulebook(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession], tmp_path: Path
) -> None:
    rulebook_id = (await _add_rulebook(db_session, tmp_path)).id
    llm = FakeLLMProvider([f"# Setup\n\n{RULE}", ""])
    parser = DeletingParser(sessionmaker, rulebook_id, LlmParser(get_settings(), llm))

    await ingest_rulebook(db_session, rulebook_id, tmp_path, parser, FakeEmbedder())

    assert len(llm.calls) == 1  # page 1 was being read; page 2 is never paid for
