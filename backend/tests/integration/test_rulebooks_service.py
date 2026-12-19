from pathlib import Path

import pytest
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.config import get_settings
from app.db.models import Chunk, ChunkType, Game, Rulebook, RulebookStatus
from app.ingestion.embedder import FakeEmbedder
from app.ingestion.pdf_info import InvalidPdfError
from app.schemas.games import GameCreate
from app.schemas.rulebooks import RulebookUpdate
from app.services.games import create_game
from app.services.rulebooks import (
    DuplicateRulebookError,
    InvalidMarkdownError,
    InvalidMoveError,
    RulebookNotFoundError,
    RulebookQueuedError,
    RulebookTooLargeError,
    add_rulebook,
    delete_rulebook,
    get_rulebook,
    list_rulebooks,
    markdown_to_edit,
    queue_ingestion,
    unread_page_reasons,
    update_markdown,
    update_rulebook,
)
from tests.helpers import make_pdf


async def add_game(session: AsyncSession, name: str = "Game") -> Game:
    return await create_game(session, GameCreate(name=name))


async def test_add_rulebook_stores_the_file_and_its_details(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game = await add_game(db_session)
    data = make_pdf(3)

    rulebook = await add_rulebook(db_session, game, "rules.pdf", data, tmp_path)

    assert rulebook.game_id == game.id
    assert rulebook.filename == "rules.pdf"
    assert rulebook.page_count == 3
    assert rulebook.storage_path == f"{rulebook.sha256}.pdf"
    assert rulebook.status == RulebookStatus.UPLOADED
    assert (tmp_path / rulebook.storage_path).read_bytes() == data


async def test_add_rulebook_keeps_several_rulebooks_for_one_game(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game = await add_game(db_session)

    rulebook_1 = await add_rulebook(db_session, game, "rules_1.pdf", make_pdf(1), tmp_path)
    rulebook_2 = await add_rulebook(db_session, game, "rules_2.pdf", make_pdf(1), tmp_path)

    assert rulebook_1.game_id == game.id
    assert rulebook_2.game_id == game.id
    assert rulebook_1.id != rulebook_2.id
    assert len(list(tmp_path.iterdir())) == 2


async def test_add_rulebook_shortens_a_long_filename(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game = await add_game(db_session)

    rulebook = await add_rulebook(db_session, game, "x" * 300, make_pdf(1), tmp_path)

    assert rulebook.filename == "x" * 255


async def test_add_rulebook_rejects_a_file_over_the_size_limit_and_stores_nothing(
    db_session: AsyncSession, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    game = await add_game(db_session)

    monkeypatch.setattr(get_settings(), "max_upload_mb", 0)

    with pytest.raises(RulebookTooLargeError):
        await add_rulebook(db_session, game, "rules.pdf", make_pdf(1), tmp_path)

    assert list(tmp_path.iterdir()) == []
    assert await db_session.scalar(select(func.count()).select_from(Rulebook)) == 0


async def test_add_rulebook_rejects_a_duplicate_even_for_another_game(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game_1 = await add_game(db_session, "Game 1")
    game_2 = await add_game(db_session, "Game 2")
    data = make_pdf(3)

    rulebook_1 = await add_rulebook(db_session, game_1, "rules.pdf", data, tmp_path)

    with pytest.raises(DuplicateRulebookError) as exc_info:
        await add_rulebook(db_session, game_2, "copy.pdf", data, tmp_path)

    assert exc_info.value.extra == {
        "duplicate_of": {"rulebook_id": rulebook_1.id, "game_id": game_1.id, "name": "Game 1"}
    }
    assert len(list(tmp_path.iterdir())) == 1


async def test_add_rulebook_rejects_the_second_of_two_uploads_at_once_and_keeps_the_file(
    db_engine: AsyncEngine, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Two requests on connections of their own that really commit, as two uploads would: the
    # test's usual session shares one transaction, whose rollback would undo the winner too.
    sessions = async_sessionmaker(db_engine, expire_on_commit=False)
    data = make_pdf(2)
    async with sessions() as setup:
        game = await add_game(setup, "Race")
    try:
        async with sessions() as winner, sessions() as loser:
            loser_commit = loser.commit

            # Both have passed the duplicate check; the other upload is saved first.
            async def winner_saves_first() -> None:
                await add_rulebook(winner, game, "first.pdf", data, tmp_path)
                await loser_commit()

            monkeypatch.setattr(loser, "commit", winner_saves_first)

            with pytest.raises(DuplicateRulebookError) as exc_info:
                await add_rulebook(loser, game, "second.pdf", data, tmp_path)

        async with sessions() as check:
            saved = (await check.scalars(select(Rulebook).where(Rulebook.game_id == game.id))).all()
        assert [rulebook.filename for rulebook in saved] == ["first.pdf"]
        assert exc_info.value.extra == {
            "duplicate_of": {"rulebook_id": saved[0].id, "game_id": game.id, "name": "Race"}
        }
        assert (tmp_path / saved[0].storage_path).read_bytes() == data
    finally:
        async with sessions() as cleanup:
            await cleanup.execute(delete(Rulebook).where(Rulebook.game_id == game.id))
            await cleanup.execute(delete(Game).where(Game.id == game.id))
            await cleanup.commit()


async def test_add_rulebook_rejects_an_unreadable_pdf_and_stores_nothing(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game = await add_game(db_session)

    with pytest.raises(InvalidPdfError, match="not a readable PDF"):
        await add_rulebook(db_session, game, "rules.pdf", b"not a pdf", tmp_path)

    assert list(tmp_path.iterdir()) == []
    assert await db_session.scalar(select(func.count()).select_from(Rulebook)) == 0


async def test_add_rulebook_removes_the_file_when_the_commit_fails(
    db_session: AsyncSession, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    game = await add_game(db_session)

    async def fail() -> None:
        raise RuntimeError("commit failed")

    monkeypatch.setattr(db_session, "commit", fail)

    with pytest.raises(RuntimeError):
        await add_rulebook(db_session, game, "rules.pdf", make_pdf(1), tmp_path)

    assert list(tmp_path.iterdir()) == []


async def test_add_rulebook_removes_the_file_when_the_row_breaks_another_rule(
    db_session: AsyncSession, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    game = await add_game(db_session)

    # As when the game is deleted while its rulebook is uploaded: no other copy of the PDF.
    async def fail() -> None:
        raise IntegrityError("INSERT INTO rulebooks", None, Exception("foreign key"))

    monkeypatch.setattr(db_session, "commit", fail)

    with pytest.raises(IntegrityError):
        await add_rulebook(db_session, game, "rules.pdf", make_pdf(1), tmp_path)

    assert list(tmp_path.iterdir()) == []


async def test_get_rulebook_raises_for_an_unknown_id(db_session: AsyncSession) -> None:
    with pytest.raises(RulebookNotFoundError, match="999"):
        await get_rulebook(db_session, 999)


async def test_list_rulebooks_sorts_by_game_name_then_filename(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game_1 = await add_game(db_session, name="Game 1")
    game_2 = await add_game(db_session, name="Game 2")

    rulebook_3 = await add_rulebook(db_session, game_2, "rules3.pdf", make_pdf(1), tmp_path)
    rulebook_2 = await add_rulebook(db_session, game_2, "rules2.pdf", make_pdf(1), tmp_path)
    rulebook_1 = await add_rulebook(db_session, game_1, "rules9.pdf", make_pdf(1), tmp_path)

    rulebooks = await list_rulebooks(db_session)

    assert rulebooks == [
        (rulebook_1, "Game 1"),
        (rulebook_2, "Game 2"),
        (rulebook_3, "Game 2"),
    ]


async def test_list_rulebooks_filters_by_game(db_session: AsyncSession, tmp_path: Path) -> None:
    game_1 = await add_game(db_session, name="Game 1")
    game_2 = await add_game(db_session, name="Game 2")

    await add_rulebook(db_session, game_1, "rules1.pdf", make_pdf(1), tmp_path)
    rulebook_2 = await add_rulebook(db_session, game_2, "rules2.pdf", make_pdf(1), tmp_path)
    rulebook_3 = await add_rulebook(db_session, game_2, "rules3.pdf", make_pdf(1), tmp_path)

    rulebooks = await list_rulebooks(db_session, game_2.id)

    assert rulebooks == [
        (rulebook_2, "Game 2"),
        (rulebook_3, "Game 2"),
    ]


async def test_update_rulebook_renames_without_touching_the_file(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game = await add_game(db_session)
    data = make_pdf(1)
    rulebook = await add_rulebook(db_session, game, "rules.pdf", data, tmp_path)
    storage_path = rulebook.storage_path

    await update_rulebook(db_session, rulebook, RulebookUpdate(filename="New file name"))

    assert rulebook.filename == "New file name"
    assert rulebook.storage_path == storage_path
    assert rulebook.game_id == game.id
    assert list(tmp_path.iterdir()) == [tmp_path / storage_path]
    assert (tmp_path / storage_path).read_bytes() == data


async def test_update_rulebook_moves_it_to_another_game(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game_1 = await add_game(db_session, name="Game 1")
    game_2 = await add_game(db_session, name="Game 2")
    data = make_pdf(1)
    rulebook = await add_rulebook(db_session, game_1, "rules.pdf", data, tmp_path)
    storage_path = rulebook.storage_path

    await update_rulebook(db_session, rulebook, RulebookUpdate(game_id=game_2.id))

    assert rulebook.filename == "rules.pdf"
    assert rulebook.storage_path == storage_path
    assert rulebook.game_id == game_2.id
    assert list(tmp_path.iterdir()) == [tmp_path / storage_path]
    assert (tmp_path / storage_path).read_bytes() == data


async def test_update_rulebook_rejects_a_move_to_a_missing_game(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game = await add_game(db_session)
    rulebook = await add_rulebook(db_session, game, "rules.pdf", make_pdf(1), tmp_path)

    with pytest.raises(InvalidMoveError, match="999"):
        await update_rulebook(db_session, rulebook, RulebookUpdate(game_id=999))

    assert rulebook.game_id == game.id


async def test_delete_rulebook_removes_its_row_and_file(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game = await add_game(db_session)
    rulebook = await add_rulebook(db_session, game, "rules.pdf", make_pdf(1), tmp_path)
    rulebook_id = rulebook.id

    await delete_rulebook(db_session, rulebook, tmp_path)

    with pytest.raises(RulebookNotFoundError, match=str(rulebook_id)):
        await get_rulebook(db_session, rulebook_id)
    assert list(tmp_path.iterdir()) == []
    assert await db_session.get(Game, game.id) is not None


async def test_delete_rulebook_succeeds_when_its_file_is_already_gone(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    game = await add_game(db_session)
    rulebook = await add_rulebook(db_session, game, "rules.pdf", make_pdf(1), tmp_path)
    rulebook_id = rulebook.id
    (tmp_path / rulebook.storage_path).unlink()

    await delete_rulebook(db_session, rulebook, tmp_path)

    assert await db_session.get(Rulebook, rulebook_id) is None


TWO_PAGES = "<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n\n# Scoring\n"
PAGE_2_UNREAD = "<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n"
NO_PAGE_READ = "<!-- page 1 -->\n\n<!-- page 2 -->\n"


async def add_parsed_rulebook(
    session: AsyncSession,
    tmp_path: Path,
    markdown: str | None = TWO_PAGES,
    status: RulebookStatus = RulebookStatus.READY,
    error: str | None = None,
    page_errors: dict[str, str] | None = None,
) -> Rulebook:
    """A two-page rulebook whose ingestion ended with this Markdown, status and errors, and with
    a chunk, which it would have only when ready."""
    rulebook = await add_rulebook(
        session, await add_game(session), "rules.pdf", make_pdf(2), tmp_path
    )
    rulebook.markdown = markdown
    rulebook.status = status
    rulebook.error = error
    rulebook.page_errors = page_errors or {}
    session.add(
        Chunk(
            rulebook_id=rulebook.id,
            game_id=rulebook.game_id,
            section_path="Setup",
            chunk_type=ChunkType.SECTION,
            page_start=1,
            page_end=1,
            content="Setup",
            embedding=FakeEmbedder().embed_query("Setup"),
        )
    )
    await session.commit()
    return rulebook


async def chunk_count(session: AsyncSession, rulebook: Rulebook) -> int:
    return (
        await session.scalar(
            select(func.count()).select_from(Chunk).where(Chunk.rulebook_id == rulebook.id)
        )
        or 0
    )


@pytest.mark.parametrize(
    ("markdown", "status", "to_edit"),
    [
        (TWO_PAGES, RulebookStatus.READY, TWO_PAGES),
        (TWO_PAGES, RulebookStatus.FAILED, TWO_PAGES),
        (PAGE_2_UNREAD, RulebookStatus.INCOMPLETE, PAGE_2_UNREAD),
        (None, RulebookStatus.INCOMPLETE, NO_PAGE_READ),
        (PAGE_2_UNREAD, RulebookStatus.PROCESSING, PAGE_2_UNREAD),
        (None, RulebookStatus.UPLOADED, None),
    ],
    ids=[
        "ready",
        "failed to index",
        "page 2 unread",
        "stopped before page 1",
        "parsing page 2",
        "waiting for its first parse",
    ],
)
async def test_markdown_to_edit_has_a_line_for_each_page_once_a_parse_stopped(
    db_session: AsyncSession,
    tmp_path: Path,
    markdown: str | None,
    status: RulebookStatus,
    to_edit: str | None,
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, markdown, status)

    assert markdown_to_edit(rulebook) == to_edit


@pytest.mark.parametrize(
    ("markdown", "status", "page_errors", "unread"),
    [
        (TWO_PAGES, RulebookStatus.READY, {}, {}),
        (PAGE_2_UNREAD, RulebookStatus.INCOMPLETE, {"2": "cut off"}, {2: "cut off"}),
        (None, RulebookStatus.INCOMPLETE, {}, {1: None, 2: None}),
        (TWO_PAGES, RulebookStatus.READY, {"2": "cut off"}, {}),
        (None, RulebookStatus.UPLOADED, {}, {}),
        (PAGE_2_UNREAD, RulebookStatus.PROCESSING, {}, {2: None}),
        # Ready means whole, so its text isn't read for unread pages.
        (PAGE_2_UNREAD, RulebookStatus.READY, {}, {}),
    ],
    ids=[
        "every page read",
        "page 2 unread after a try",
        "no page tried",
        "a reason for a page typed in since",
        "waiting for its first parse",
        "parsing page 2",
        "ready",
    ],
)
async def test_unread_page_reasons_gives_each_unread_page_its_last_reason(
    db_session: AsyncSession,
    tmp_path: Path,
    markdown: str | None,
    status: RulebookStatus,
    page_errors: dict[str, str],
    unread: dict[int, str | None],
) -> None:
    rulebook = await add_parsed_rulebook(
        db_session, tmp_path, markdown, status, page_errors=page_errors
    )

    assert unread_page_reasons(rulebook) == unread


@pytest.mark.parametrize(
    ("stored", "status"),
    [
        (TWO_PAGES, RulebookStatus.READY),
        (TWO_PAGES, RulebookStatus.FAILED),
        (PAGE_2_UNREAD, RulebookStatus.INCOMPLETE),
        (None, RulebookStatus.INCOMPLETE),
    ],
    ids=["ready", "failed to index", "page 2 unread", "no page read"],
)
async def test_update_markdown_with_every_page_marks_the_rulebook_to_be_ingested_with_no_chunks(
    db_session: AsyncSession, tmp_path: Path, stored: str | None, status: RulebookStatus
) -> None:
    rulebook = await add_parsed_rulebook(
        db_session, tmp_path, stored, status, "the embedding model couldn't load"
    )
    edited = TWO_PAGES.replace("# Scoring", "# Scoring\n\nThe most points wins.")

    await update_markdown(db_session, rulebook, edited)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status, rulebook.error) == (
        edited,
        RulebookStatus.UPLOADED,
        None,
    )
    # Search stops until the edit is indexed, rather than answer from the text before it.
    assert await chunk_count(db_session, rulebook) == 0


@pytest.mark.parametrize(
    ("stored", "status"),
    [(TWO_PAGES, RulebookStatus.READY), (PAGE_2_UNREAD, RulebookStatus.INCOMPLETE)],
    ids=["ready", "incomplete"],
)
async def test_update_markdown_with_a_page_left_empty_makes_it_incomplete_with_no_chunks(
    db_session: AsyncSession, tmp_path: Path, stored: str, status: RulebookStatus
) -> None:
    # Saving is free: the model reads the empty page only when Retry asks for it.
    rulebook = await add_parsed_rulebook(
        db_session, tmp_path, stored, status, "the connection dropped", {"2": "cut off"}
    )
    edited = "<!-- page 1 -->\n\n# Set-up\n\n<!-- page 2 -->\n"

    await update_markdown(db_session, rulebook, edited)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status, rulebook.error, rulebook.page_errors) == (
        edited,
        RulebookStatus.INCOMPLETE,
        "the connection dropped",
        {"2": "cut off"},
    )
    assert await chunk_count(db_session, rulebook) == 0


@pytest.mark.parametrize("status", [RulebookStatus.UPLOADED, RulebookStatus.PROCESSING])
async def test_update_markdown_rejects_a_rulebook_queued_or_being_ingested(
    db_session: AsyncSession, tmp_path: Path, status: RulebookStatus
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, status=status)

    with pytest.raises(RulebookQueuedError, match="already queued or being ingested"):
        await update_markdown(db_session, rulebook, TWO_PAGES.replace("Setup", "Set-up"))

    assert rulebook.markdown == TWO_PAGES


async def start_ingestion_elsewhere(session: AsyncSession, rulebook: Rulebook) -> None:
    """Mark the rulebook processing as another request or the worker would: in the database only,
    so the loaded object still shows its old status."""
    await session.execute(
        update(Rulebook)
        .where(Rulebook.id == rulebook.id)
        .values(status=RulebookStatus.PROCESSING)
        .execution_options(synchronize_session=False)
    )


@pytest.mark.parametrize(
    "edited",
    [TWO_PAGES.replace("Setup", "Set-up"), "<!-- page 1 -->\n\n# Set-up\n\n<!-- page 2 -->\n"],
    ids=["every page", "page 2 left empty"],
)
async def test_update_markdown_rejects_a_rulebook_queued_after_it_was_loaded(
    db_session: AsyncSession, tmp_path: Path, edited: str
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path)
    await start_ingestion_elsewhere(db_session, rulebook)

    with pytest.raises(RulebookQueuedError, match="already queued or being ingested"):
        await update_markdown(db_session, rulebook, edited)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status) == (TWO_PAGES, RulebookStatus.PROCESSING)
    assert await chunk_count(db_session, rulebook) == 1


@pytest.mark.parametrize(
    "edited",
    [
        "<!-- page 1 -->\n\n# Setup\n",
        "<!-- page 2 -->\n\n# Scoring\n\n<!-- page 1 -->\n\n# Setup\n",
        "# Setup\n\n# Scoring\n",
        "<!-- page 1 -->\n\n# Setup\n\nRoll. <!-- page 2 -->\n\n# Scoring\n",
        "<!-- page 1 -->\n\n# Setup\n\n  <!-- page 2 -->\n\n# Scoring\n",
        TWO_PAGES + "\n<!-- page 9 --> \n\nVariants.\n",
        TWO_PAGES + "\n<!-- page 9 -->\u00a0\n\nVariants.\n",
        TWO_PAGES + "\r\n<!-- page 9 -->\r\n\r\nVariants.\r\n",
    ],
    ids=[
        "page 2 missing",
        "out of order",
        "no page lines",
        "page 2 inside a line",
        "page 2 indented",
        "a page 9 with a trailing space",
        "a page 9 with a no-break space",
        "a page 9 with CRLF",
    ],
)
async def test_update_markdown_rejects_markdown_without_each_page_line_in_order(
    db_session: AsyncSession, tmp_path: Path, edited: str
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path)

    with pytest.raises(InvalidMarkdownError, match=r"<!-- page 1 --> to <!-- page 2 -->, in order"):
        await update_markdown(db_session, rulebook, edited)

    assert (rulebook.markdown, rulebook.status) == (TWO_PAGES, RulebookStatus.READY)


@pytest.mark.parametrize(
    ("stored", "status"),
    [(TWO_PAGES, RulebookStatus.FAILED), (PAGE_2_UNREAD, RulebookStatus.INCOMPLETE)],
    ids=["failed to index", "page 2 unread"],
)
async def test_queue_ingestion_keeps_the_markdown_and_page_errors_to_reuse(
    db_session: AsyncSession, tmp_path: Path, stored: str, status: RulebookStatus
) -> None:
    rulebook = await add_parsed_rulebook(
        db_session, tmp_path, stored, status, "the connection dropped", {"2": "cut off"}
    )

    await queue_ingestion(db_session, rulebook, reparse=False)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status, rulebook.error, rulebook.page_errors) == (
        stored,
        RulebookStatus.UPLOADED,
        None,
        {"2": "cut off"},
    )
    assert await chunk_count(db_session, rulebook) == 1


async def test_queue_ingestion_with_reparse_clears_the_text_page_errors_and_chunks(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, page_errors={"2": "cut off"})

    await queue_ingestion(db_session, rulebook, reparse=True)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status, rulebook.page_errors) == (
        NO_PAGE_READ,
        RulebookStatus.UPLOADED,
        {},
    )
    assert await chunk_count(db_session, rulebook) == 0


@pytest.mark.parametrize("status", [RulebookStatus.UPLOADED, RulebookStatus.PROCESSING])
async def test_queue_ingestion_rejects_a_rulebook_queued_or_being_ingested(
    db_session: AsyncSession, tmp_path: Path, status: RulebookStatus
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, status=status)

    with pytest.raises(RulebookQueuedError, match="already queued or being ingested"):
        await queue_ingestion(db_session, rulebook, reparse=True)

    assert rulebook.markdown == TWO_PAGES


async def test_queue_ingestion_rejects_a_rulebook_queued_after_it_was_loaded(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, status=RulebookStatus.FAILED)
    await start_ingestion_elsewhere(db_session, rulebook)

    with pytest.raises(RulebookQueuedError, match="already queued or being ingested"):
        await queue_ingestion(db_session, rulebook, reparse=True)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status) == (TWO_PAGES, RulebookStatus.PROCESSING)
    assert await chunk_count(db_session, rulebook) == 1
