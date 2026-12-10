from pathlib import Path

import pytest
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.config import get_settings
from app.db.models import Game, Rulebook, RulebookStatus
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
    first_unread_page,
    get_rulebook,
    list_rulebooks,
    markdown_to_edit,
    queue_ingestion,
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
FIRST_PAGE = "<!-- page 1 -->\n\n# Setup\n"


async def add_parsed_rulebook(
    session: AsyncSession,
    tmp_path: Path,
    markdown: str | None = TWO_PAGES,
    status: RulebookStatus = RulebookStatus.READY,
    error: str | None = None,
) -> Rulebook:
    """A two-page rulebook whose ingestion ended with this Markdown, status and error."""
    rulebook = await add_rulebook(
        session, await add_game(session), "rules.pdf", make_pdf(2), tmp_path
    )
    rulebook.markdown = markdown
    rulebook.status = status
    rulebook.error = error
    await session.commit()
    return rulebook


@pytest.mark.parametrize(
    ("markdown", "status", "to_edit"),
    [
        (TWO_PAGES, RulebookStatus.READY, TWO_PAGES),
        (TWO_PAGES, RulebookStatus.FAILED, TWO_PAGES),
        (FIRST_PAGE, RulebookStatus.FAILED, FIRST_PAGE + "\n<!-- page 2 -->\n"),
        (None, RulebookStatus.FAILED, "<!-- page 1 -->\n\n<!-- page 2 -->\n"),
        (FIRST_PAGE, RulebookStatus.PROCESSING, None),
        (None, RulebookStatus.UPLOADED, None),
    ],
    ids=[
        "ready",
        "failed after its parse",
        "failed on page 2",
        "failed on page 1",
        "parsing page 2",
        "waiting for its parse",
    ],
)
async def test_markdown_to_edit_fills_in_the_pages_a_failed_parse_did_not_reach(
    db_session: AsyncSession,
    tmp_path: Path,
    markdown: str | None,
    status: RulebookStatus,
    to_edit: str | None,
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, markdown, status)

    assert markdown_to_edit(rulebook) == to_edit


@pytest.mark.parametrize(
    ("markdown", "status", "unread_from"),
    [
        (TWO_PAGES, RulebookStatus.READY, None),
        (TWO_PAGES, RulebookStatus.FAILED, None),
        (FIRST_PAGE, RulebookStatus.FAILED, 2),
        (None, RulebookStatus.FAILED, 1),
        (FIRST_PAGE, RulebookStatus.PROCESSING, None),
    ],
    ids=["ready", "failed after its parse", "failed on page 2", "failed on page 1", "parsing"],
)
async def test_first_unread_page_is_where_a_failed_parse_stopped(
    db_session: AsyncSession,
    tmp_path: Path,
    markdown: str | None,
    status: RulebookStatus,
    unread_from: int | None,
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, markdown, status)

    assert first_unread_page(rulebook) == unread_from


async def test_update_markdown_replaces_it_and_marks_the_rulebook_to_be_ingested(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await add_parsed_rulebook(
        db_session, tmp_path, TWO_PAGES, RulebookStatus.FAILED, "the embedding model couldn't load"
    )
    edited = TWO_PAGES.replace("# Scoring", "# Scoring\n\nThe most points wins.")

    await update_markdown(db_session, rulebook, edited)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status, rulebook.error) == (
        edited,
        RulebookStatus.UPLOADED,
        None,
    )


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


async def test_update_markdown_rejects_a_rulebook_queued_after_it_was_loaded(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path)
    await start_ingestion_elsewhere(db_session, rulebook)

    with pytest.raises(RulebookQueuedError, match="already queued or being ingested"):
        await update_markdown(db_session, rulebook, TWO_PAGES.replace("Setup", "Set-up"))

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status) == (TWO_PAGES, RulebookStatus.PROCESSING)


@pytest.mark.parametrize("stored", [None, FIRST_PAGE], ids=["none", "page 1 of 2"])
async def test_update_markdown_takes_the_pages_a_failed_parse_did_not_reach_typed_in(
    db_session: AsyncSession, tmp_path: Path, stored: str | None
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, stored, RulebookStatus.FAILED)

    await update_markdown(db_session, rulebook, TWO_PAGES)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status) == (TWO_PAGES, RulebookStatus.UPLOADED)


@pytest.mark.parametrize(
    ("stored", "edited", "kept"),
    [
        (
            FIRST_PAGE,
            "<!-- page 1 -->\n\n# Set-up\n\n<!-- page 2 -->\n",
            "<!-- page 1 -->\n\n# Set-up\n",
        ),
        (None, "<!-- page 1 -->\n\n<!-- page 2 -->\n", None),
    ],
    ids=["page 1 corrected", "nothing typed in"],
)
async def test_update_markdown_keeps_a_failed_rulebook_failed_with_its_unread_pages_left_to_read(
    db_session: AsyncSession, tmp_path: Path, stored: str | None, edited: str, kept: str | None
) -> None:
    # Saving is free: the model reads the empty pages at the end when Retry asks for them.
    rulebook = await add_parsed_rulebook(
        db_session, tmp_path, stored, RulebookStatus.FAILED, "page 2 couldn't be read"
    )

    await update_markdown(db_session, rulebook, edited)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status, rulebook.error) == (
        kept,
        RulebookStatus.FAILED,
        "page 2 couldn't be read",
    )
    assert first_unread_page(rulebook) == (2 if kept else 1)


async def test_update_markdown_rejects_unread_pages_left_to_read_once_queued_after_loading(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path, FIRST_PAGE, RulebookStatus.FAILED)
    await start_ingestion_elsewhere(db_session, rulebook)

    with pytest.raises(RulebookQueuedError, match="already queued or being ingested"):
        await update_markdown(
            db_session, rulebook, "<!-- page 1 -->\n\n# Set-up\n\n<!-- page 2 -->\n"
        )

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status) == (FIRST_PAGE, RulebookStatus.PROCESSING)


@pytest.mark.parametrize(
    "edited",
    [
        FIRST_PAGE,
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


@pytest.mark.parametrize("stored", [TWO_PAGES, FIRST_PAGE], ids=["every page", "page 1 of 2"])
async def test_queue_ingestion_keeps_the_markdown_to_reuse_or_finish(
    db_session: AsyncSession, tmp_path: Path, stored: str
) -> None:
    rulebook = await add_parsed_rulebook(
        db_session, tmp_path, stored, RulebookStatus.FAILED, "the connection dropped"
    )

    await queue_ingestion(db_session, rulebook, reparse=False)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status, rulebook.error) == (
        stored,
        RulebookStatus.UPLOADED,
        None,
    )


async def test_queue_ingestion_with_reparse_drops_the_markdown(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    rulebook = await add_parsed_rulebook(db_session, tmp_path)

    await queue_ingestion(db_session, rulebook, reparse=True)

    await db_session.refresh(rulebook)
    assert (rulebook.markdown, rulebook.status) == (None, RulebookStatus.UPLOADED)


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
