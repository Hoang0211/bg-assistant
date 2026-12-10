import asyncio
import hashlib
from pathlib import Path

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.limits import fits_integer
from app.db.models import Game, Rulebook, RulebookStatus
from app.errors import NotFoundError, RuleViolationError, TooLargeError
from app.ingestion.markdown_elements import (
    has_every_page,
    resume_point,
    with_every_page,
    without_unread_end,
)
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


def first_unread_page(rulebook: Rulebook) -> int | None:
    """The first page a failed rulebook's parse never read, where Retry goes on from, or None
    when every page was read or the rulebook isn't failed."""
    if rulebook.status != RulebookStatus.FAILED:
        return None
    _, done = resume_point(rulebook.markdown, rulebook.page_count)
    return done + 1 if done < rulebook.page_count else None


def markdown_to_edit(rulebook: Rulebook) -> str | None:
    """The rulebook's Markdown to read and correct, or None while a parse is still to come.

    A failed rulebook whose parse never finished, such as one with a page the model can't read,
    gets the pages it has and an empty line for each page left, so the rest can be typed in.
    """
    markdown = rulebook.markdown
    if markdown and has_every_page(markdown, rulebook.page_count):
        return markdown
    if first_unread_page(rulebook) is not None:
        return with_every_page(markdown, rulebook.page_count)
    return None


async def _update_unless_ingesting(
    session: AsyncSession, rulebook: Rulebook, changes: dict[str, str | None], queue: bool = True
) -> Rulebook:
    # While it's queued or being ingested, a new job or new Markdown would race the one running.
    # The status is checked in the same statement that writes the change, so two requests at once
    # can't both pass: the second waits for the first's row lock, then sees its status.
    status = {"status": RulebookStatus.UPLOADED, "error": None} if queue else {}
    changed = await session.scalar(
        update(Rulebook)
        .where(
            Rulebook.id == rulebook.id,
            Rulebook.status.not_in([RulebookStatus.UPLOADED, RulebookStatus.PROCESSING]),
        )
        .values(**status, **changes)
        .returning(Rulebook.id)
        .execution_options(synchronize_session=False)
    )
    if changed is None:
        raise RulebookQueuedError("the rulebook is already queued or being ingested")
    await session.commit()
    await session.refresh(rulebook)
    return rulebook


async def update_markdown(session: AsyncSession, rulebook: Rulebook, markdown: str) -> Rulebook:
    """Replace a rulebook's Markdown and mark it to be ingested from it, with no model call.

    The caller queues it if it was marked (its status is now uploaded). The new Markdown must
    keep every page line, 1 to the page count in order, because the chunks' page citations come
    from them.

    A failed parse's pages it never read are kept for Retry when left empty at the end: only the
    pages up to the last one typed in are stored, and if that leaves pages to read, the
    rulebook stays failed and isn't queued, so a save never costs a model call.
    """
    if not has_every_page(markdown, rulebook.page_count):
        raise InvalidMarkdownError(
            "the Markdown must keep one line for each page, from <!-- page 1 --> to "
            f"<!-- page {rulebook.page_count} -->, in order"
        )

    unread_from = first_unread_page(rulebook)
    if unread_from is not None:
        markdown = without_unread_end(markdown, unread_from)
        if not has_every_page(markdown, rulebook.page_count):
            return await _update_unless_ingesting(
                session, rulebook, {"markdown": markdown or None}, queue=False
            )
    return await _update_unless_ingesting(session, rulebook, {"markdown": markdown})


async def queue_ingestion(session: AsyncSession, rulebook: Rulebook, reparse: bool) -> Rulebook:
    """Mark a rulebook to be ingested again; the caller queues it.

    Its stored Markdown is reused, or finished from its first missing page. With `reparse` it's
    dropped now, so every page is read again even if the backend restarts before the job runs.
    """
    return await _update_unless_ingesting(session, rulebook, {"markdown": None} if reparse else {})
