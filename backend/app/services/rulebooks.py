import asyncio
import hashlib
from collections.abc import Mapping
from pathlib import Path

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.limits import fits_integer
from app.db.models import Chunk, Game, Rulebook, RulebookStatus
from app.errors import NotFoundError, RuleViolationError, TooLargeError
from app.ingestion.markdown_elements import empty_pages, has_every_page, is_whole, unread_pages
from app.ingestion.pdf_info import read_page_count
from app.schemas.rulebooks import RulebookUpdate
from app.storage import remove_files, write_file


class RulebookTooLargeError(TooLargeError):
    """Raised when an uploaded PDF is over max_upload_mb."""


class RulebookNotFoundError(NotFoundError):
    """Raised when no rulebook has the requested id."""


class InvalidMoveError(RuleViolationError):
    """Raised when a rulebook is moved to a game that doesn't exist."""


class DuplicateRulebookError(RuleViolationError):
    """Raised when the uploaded PDF is already stored as a rulebook."""


class RulebookQueuedError(RuleViolationError):
    """Raised when a rulebook that's queued or being ingested is edited or queued again."""


class InvalidMarkdownError(RuleViolationError):
    """Raised when Markdown can't be saved as a rulebook's: it lacks a page line."""


async def _raise_if_stored(session: AsyncSession, sha256: str) -> None:
    """Raise DuplicateRulebookError, naming the rulebook and its game, if this PDF is stored."""
    existing = (
        await session.execute(
            select(Rulebook, Game.name)
            .join(Game, Rulebook.game_id == Game.id)
            .where(Rulebook.sha256 == sha256)
        )
    ).first()
    if existing is not None:
        duplicate, game_name = existing
        raise DuplicateRulebookError(
            f"this PDF is already in the library, for {game_name}",
            duplicate_of={
                "rulebook_id": duplicate.id,
                "game_id": duplicate.game_id,
                "name": game_name,
            },
        )


async def add_rulebook(
    session: AsyncSession, game: Game, filename: str, data: bytes, upload_dir: Path
) -> Rulebook:
    """Store a PDF as one of the game's rulebooks; nothing is kept if any step fails."""
    max_upload_mb = get_settings().max_upload_mb
    if len(data) > max_upload_mb * 1024 * 1024:
        raise RulebookTooLargeError(f"the PDF is over {max_upload_mb} MB")

    sha256 = hashlib.sha256(data).hexdigest()
    await _raise_if_stored(session, sha256)

    page_count = read_page_count(data)

    # Write the file before the row: a leftover file is harmless (the same PDF always gets
    # the same name), but a row pointing at a missing file would break ingestion.
    storage_path = f"{sha256}.pdf"
    path = upload_dir / storage_path
    await asyncio.to_thread(write_file, path, data)

    rulebook = Rulebook(
        game_id=game.id,
        filename=filename[:255],
        storage_path=storage_path,
        page_count=page_count,
        sha256=sha256,
    )
    try:
        session.add(rulebook)
        await session.commit()
    except IntegrityError:
        # The same PDF uploaded twice at once: both passed the check above, and the other was
        # saved first. The file is that rulebook's now, so it stays.
        await session.rollback()
        await _raise_if_stored(session, sha256)
        await asyncio.to_thread(path.unlink, missing_ok=True)
        raise
    except Exception:
        await asyncio.to_thread(path.unlink, missing_ok=True)
        raise
    return rulebook


async def get_rulebook(session: AsyncSession, rulebook_id: int) -> Rulebook:
    """Return the rulebook with its id, or raise RulebookNotFoundError."""
    rulebook = await session.get(Rulebook, rulebook_id) if fits_integer(rulebook_id) else None
    if rulebook is None:
        raise RulebookNotFoundError(f"rulebook {rulebook_id} does not exist")
    return rulebook


async def list_rulebooks(
    session: AsyncSession, game_id: int | None = None
) -> list[tuple[Rulebook, str]]:
    """Return all rulebooks or rulebooks that match this game id."""

    statement = (
        select(Rulebook, Game.name)
        .join(Game, Rulebook.game_id == Game.id)
        .order_by(Game.name, Rulebook.filename)
    )

    if game_id is not None:
        statement = statement.where(Rulebook.game_id == game_id)

    result = await session.execute(statement)
    return [(rulebook, name) for rulebook, name in result.all()]


async def update_rulebook(
    session: AsyncSession, rulebook: Rulebook, data: RulebookUpdate
) -> Rulebook:
    """Rename a rulebook or move it to another game; only the fields sent change."""
    changes = data.model_dump(exclude_unset=True)

    if "game_id" in changes and await session.get(Game, changes["game_id"]) is None:
        raise InvalidMoveError(f"game {changes['game_id']} does not exist")

    for field, value in changes.items():
        setattr(rulebook, field, value)
    await session.commit()
    return rulebook


async def delete_rulebook(session: AsyncSession, rulebook: Rulebook, upload_dir: Path) -> None:
    """Delete a rulebook and its stored PDF."""
    storage_path = rulebook.storage_path
    await session.delete(rulebook)
    await session.commit()
    await remove_files(upload_dir, [storage_path])


def markdown_to_edit(rulebook: Rulebook) -> str | None:
    """The rulebook's Markdown to read and correct, with a line for each page, or None while its
    first parse is still to come.

    A rulebook whose parse stopped before it saved a page gets every page's line with nothing
    under it, so its text can be typed in.
    """
    markdown = rulebook.markdown
    if markdown is not None and has_every_page(markdown, rulebook.page_count):
        return markdown
    if rulebook.status in (RulebookStatus.INCOMPLETE, RulebookStatus.FAILED):
        return empty_pages(rulebook.page_count)
    return None


def unread_page_reasons(rulebook: Rulebook) -> dict[int, str | None]:
    """The pages still unread in the Markdown to edit, each with why the last try at it failed,
    if it was tried.

    A ready rulebook has none, since only whole text is indexed, so its text isn't read: the lists
    ask for every rulebook's count each time they're polled."""
    if rulebook.status == RulebookStatus.READY:
        return {}
    markdown = markdown_to_edit(rulebook)
    if markdown is None:
        return {}
    return {page: rulebook.page_errors.get(str(page)) for page in unread_pages(markdown)}


async def _update_unless_ingesting(
    session: AsyncSession,
    rulebook: Rulebook,
    values: Mapping[str, object],
    delete_chunks: bool = False,
) -> Rulebook:
    # While it's queued or being ingested, a new job or new Markdown would race the one running.
    # The status is checked in the same statement that writes the change, so two requests at once
    # can't both pass: the second waits for the first's row lock, then sees its status.
    changed = await session.scalar(
        update(Rulebook)
        .where(
            Rulebook.id == rulebook.id,
            Rulebook.status.not_in([RulebookStatus.UPLOADED, RulebookStatus.PROCESSING]),
        )
        .values(**values)
        .returning(Rulebook.id)
        .execution_options(synchronize_session=False)
    )
    if changed is None:
        raise RulebookQueuedError("the rulebook is already queued or being ingested")
    if delete_chunks:
        # In the same transaction, so search never sees chunks of text that's no longer whole.
        await session.execute(delete(Chunk).where(Chunk.rulebook_id == rulebook.id))
    await session.commit()
    await session.refresh(rulebook)
    return rulebook


_QUEUED: dict[str, object] = {"status": RulebookStatus.UPLOADED, "error": None}
_INCOMPLETE: dict[str, object] = {"status": RulebookStatus.INCOMPLETE}


async def update_markdown(session: AsyncSession, rulebook: Rulebook, markdown: str) -> Rulebook:
    """Replace a rulebook's Markdown, which must keep every page line, 1 to the page count in
    order, because the chunks' page citations come from them.

    With every page read, the rulebook is marked to be indexed from it, with no model call; the
    caller queues it (its status is now uploaded). With a page left empty it's incomplete, not
    queued, so a save never costs a model call. Either way its chunks are deleted, so search never
    uses text older than what was saved.
    """
    if not has_every_page(markdown, rulebook.page_count):
        raise InvalidMarkdownError(
            "the Markdown must keep one line for each page, from <!-- page 1 --> to "
            f"<!-- page {rulebook.page_count} -->, in order"
        )

    status = _QUEUED if is_whole(markdown, rulebook.page_count) else _INCOMPLETE
    return await _update_unless_ingesting(
        session, rulebook, {**status, "markdown": markdown}, delete_chunks=True
    )


async def queue_ingestion(session: AsyncSession, rulebook: Rulebook, reparse: bool) -> Rulebook:
    """Mark a rulebook to be ingested again; the caller queues it.

    Its stored Markdown is reused, and only its unread pages are read. With `reparse` its text,
    page errors and chunks are cleared now, so every page is read again, even if the backend
    restarts before the job runs, and search stops until the new text is whole.
    """
    if not reparse:
        return await _update_unless_ingesting(session, rulebook, _QUEUED)
    values = {**_QUEUED, "markdown": empty_pages(rulebook.page_count), "page_errors": {}}
    return await _update_unless_ingesting(session, rulebook, values, delete_chunks=True)
