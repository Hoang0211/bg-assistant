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
    error: str | None
    parse_report: ParseReportRead | None  # set once the rulebook is ready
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


class RulebookMarkdown(BaseModel):
    """A rulebook's Markdown, with a `<!-- page N -->` line before each page.

    Null while a parse is still to come. A failed rulebook whose parse never finished has the
    pages it has, and an empty line for each page left, to type in or have Retry read.
    """

    markdown: str | None
    # The first page the parse never read, so `unread_from` to the last are the ones Retry
    # reads; null when every page was read or the rulebook isn't failed.
    unread_from: int | None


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
