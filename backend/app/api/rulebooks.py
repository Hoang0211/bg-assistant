from fastapi import APIRouter, UploadFile, status
from fastapi.responses import FileResponse

from app.api.deps import IngestionWorkerDep, SessionDep, UploadDirDep
from app.db.models import Rulebook, RulebookStatus
from app.schemas.rulebooks import (
    ParseReportRead,
    RulebookIngest,
    RulebookMarkdown,
    RulebookMarkdownUpdate,
    RulebookRead,
    RulebookUpdate,
    UnreadPage,
)
from app.services import games as games_service
from app.services import rulebooks as rulebooks_service

router = APIRouter(tags=["rulebooks"])


def _to_read(rulebook: Rulebook, game_name: str) -> RulebookRead:
    return RulebookRead(
        id=rulebook.id,
        game_id=rulebook.game_id,
        game_name=game_name,
        filename=rulebook.filename,
        page_count=rulebook.page_count,
        status=rulebook.status,
        error=rulebook.error,
        parse_report=(
            None
            if rulebook.parse_report is None
            else ParseReportRead.model_validate(rulebook.parse_report)
        ),
        unread_page_count=len(rulebooks_service.unread_page_reasons(rulebook)),
        created_at=rulebook.created_at,
        updated_at=rulebook.updated_at,
    )


@router.get("/games/{game_id}/rulebooks")
async def list_game_rulebooks(game_id: int, session: SessionDep) -> list[RulebookRead]:
    """Return one game's rulebooks, sorted by filename."""
    await games_service.get_game(session, game_id)
    rows = await rulebooks_service.list_rulebooks(session, game_id)

    return [_to_read(rulebook, game_name) for rulebook, game_name in rows]


@router.post("/games/{game_id}/rulebooks", status_code=status.HTTP_201_CREATED)
async def add_rulebook(
    game_id: int,
    file: UploadFile,
    session: SessionDep,
    upload_dir: UploadDirDep,
    worker: IngestionWorkerDep,
) -> RulebookRead:
    """Add a PDF as one of the game's rulebooks and queue it for ingestion."""
    game = await games_service.get_game(session, game_id)
    data = await file.read()

    rulebook = await rulebooks_service.add_rulebook(
        session, game, file.filename or "rulebook.pdf", data, upload_dir
    )
    worker.enqueue(rulebook.id)

    return _to_read(rulebook, game.name)


@router.get("/rulebooks")
async def list_rulebooks(session: SessionDep) -> list[RulebookRead]:
    """Return all rulebooks, sorted by game name, then filename."""
    rows = await rulebooks_service.list_rulebooks(session)

    return [_to_read(rulebook, game_name) for rulebook, game_name in rows]


@router.get("/rulebooks/{rulebook_id}/file", response_class=FileResponse)
async def get_rulebook_file(
    rulebook_id: int, session: SessionDep, upload_dir: UploadDirDep
) -> FileResponse:
    """Return the rulebook's PDF, with support for range requests."""
    rulebook = await rulebooks_service.get_rulebook(session, rulebook_id)
    game = await games_service.get_game(session, rulebook.game_id)

    return FileResponse(
        upload_dir / rulebook.storage_path,
        media_type="application/pdf",
        filename=f"{game.name} - {rulebook.filename}",
        content_disposition_type="inline",
    )


@router.patch("/rulebooks/{rulebook_id}")
async def update_rulebook(
    rulebook_id: int, data: RulebookUpdate, session: SessionDep
) -> RulebookRead:
    """Rename a rulebook or move it to another game; only the fields sent change."""
    rulebook = await rulebooks_service.get_rulebook(session, rulebook_id)
    rulebook = await rulebooks_service.update_rulebook(session, rulebook, data)
    game = await games_service.get_game(session, rulebook.game_id)

    return _to_read(rulebook, game.name)


@router.delete("/rulebooks/{rulebook_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_rulebook(rulebook_id: int, session: SessionDep, upload_dir: UploadDirDep) -> None:
    """Delete a rulebook and its stored PDF."""
    rulebook = await rulebooks_service.get_rulebook(session, rulebook_id)
    await rulebooks_service.delete_rulebook(session, rulebook, upload_dir)


@router.get("/rulebooks/{rulebook_id}/markdown")
async def get_rulebook_markdown(rulebook_id: int, session: SessionDep) -> RulebookMarkdown:
    """Return the rulebook's Markdown, or null while its first parse is still to come, and the
    pages still unread, each with why the last try at it failed."""
    rulebook = await rulebooks_service.get_rulebook(session, rulebook_id)

    return RulebookMarkdown(
        markdown=rulebooks_service.markdown_to_edit(rulebook),
        unread_pages=[
            UnreadPage(page=page, reason=reason)
            for page, reason in rulebooks_service.unread_page_reasons(rulebook).items()
        ],
    )


@router.put("/rulebooks/{rulebook_id}/markdown")
async def update_rulebook_markdown(
    rulebook_id: int,
    data: RulebookMarkdownUpdate,
    session: SessionDep,
    worker: IngestionWorkerDep,
) -> RulebookRead:
    """Replace the rulebook's Markdown and queue it, so its chunks are rebuilt from it for free.

    With a page left empty, it's incomplete instead, unqueued, and not searched until every page
    is typed in or read by Retry.
    """
    rulebook = await rulebooks_service.get_rulebook(session, rulebook_id)
    rulebook = await rulebooks_service.update_markdown(session, rulebook, data.markdown)
    if rulebook.status == RulebookStatus.UPLOADED:
        worker.enqueue(rulebook.id)
    game = await games_service.get_game(session, rulebook.game_id)

    return _to_read(rulebook, game.name)


@router.post("/rulebooks/{rulebook_id}/ingest", status_code=status.HTTP_202_ACCEPTED)
async def queue_rulebook_ingestion(
    rulebook_id: int, data: RulebookIngest, session: SessionDep, worker: IngestionWorkerDep
) -> RulebookRead:
    """Queue the rulebook to be ingested again.

    Its stored Markdown is reused, and only its unread pages are read, so only those are paid
    for; with `reparse`, its text and chunks are cleared now and the model reads every page again.
    """
    rulebook = await rulebooks_service.get_rulebook(session, rulebook_id)
    rulebook = await rulebooks_service.queue_ingestion(session, rulebook, data.reparse)
    worker.enqueue(rulebook.id)
    game = await games_service.get_game(session, rulebook.game_id)

    return _to_read(rulebook, game.name)
