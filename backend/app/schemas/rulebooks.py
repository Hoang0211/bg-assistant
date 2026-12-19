from datetime import datetime
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.db.limits import DbInt
from app.db.models import RulebookStatus


class ParseReportRead(BaseModel):
    """How well a rulebook parsed; the UI shows warnings for the listed pages."""

    chunk_count: int
    empty_pages: list[int]


class RulebookRead(BaseModel):
    """A rulebook as returned by the API, with its game's current name."""

    id: int
    game_id: int
    game_name: str
    filename: str
    page_count: int
    status: RulebookStatus
    error: str | None  # why the last ingestion stopped, unless only pages were left unread
    parse_report: ParseReportRead | None  # set once the rulebook is ready
    # The pages still unread, so not yet searched; 0 before the first parse.
    unread_page_count: int
    created_at: datetime
    updated_at: datetime


class RulebookUpdate(BaseModel):
    """Body for renaming a rulebook or moving it to another game; send only what changes."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    game_id: DbInt | None = None
    filename: Annotated[str, Field(min_length=1, max_length=255)] | None = None

    @model_validator(mode="after")
    def reject_nulls(self) -> Self:
        """Reject null for any field that was sent: both columns are required."""
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class UnreadPage(BaseModel):
    """A page with nothing under its line yet, for Retry to read or to be typed in."""

    page: int
    reason: str | None  # why the last try at reading it failed; null if it wasn't tried


class RulebookMarkdown(BaseModel):
    """A rulebook's Markdown, with a `<!-- page N -->` line before each page, and under it the
    page's text, `<!-- blank -->` for a blank page, or nothing for a page still unread.

    Null while the first parse is still to come.
    """

    markdown: str | None
    unread_pages: list[UnreadPage]


class RulebookMarkdownUpdate(BaseModel):
    """Body for replacing a rulebook's Markdown; it must keep each page's line, in order."""

    model_config = ConfigDict(extra="forbid")

    markdown: str


class RulebookIngest(BaseModel):
    """Body for ingesting a rulebook again."""

    model_config = ConfigDict(extra="forbid")

    # Read every page with the model again (and pay for it), instead of reusing or finishing the
    # stored Markdown.
    reparse: bool = False
