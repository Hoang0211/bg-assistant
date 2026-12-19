"""add page errors and the incomplete status to rulebooks

Revision ID: 5f2b9e0d4a17
Revises: 3e8a51c7d2f4
Create Date: 2026-12-18 10:00:00.000000

"""

import re
from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5f2b9e0d4a17"
down_revision: str | Sequence[str] | None = "3e8a51c7d2f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The rules below are copied, not imported from the app, so the migration keeps working when
# the app's code changes.
_PAGE_LINE = re.compile(r"<!-- page (\d+) -->")
_BLANK = "<!-- blank -->"
_STATUS_CHECK = "ck_rulebooks_rulebookstatus"
_OLD_STATUSES = "'uploaded', 'processing', 'ready', 'failed'"
_NEW_STATUSES = "'uploaded', 'processing', 'ready', 'incomplete', 'failed'"


def _pages(markdown: str) -> list[tuple[int, list[str]]] | None:
    """Each page's number and lines, or None when the page lines aren't 1 to N in order."""
    pages: list[tuple[int, list[str]]] = []
    for line in markdown.splitlines():
        if marker := _PAGE_LINE.fullmatch(line.rstrip()):
            pages.append((int(marker[1]), []))
        elif pages:
            pages[-1][1].append(line)
    numbers = [number for number, _ in pages]
    return pages if numbers == list(range(1, len(numbers) + 1)) else None


def _converted(markdown: str | None, page_count: int) -> str | None:
    """The Markdown in the new form. Before, a parse stored only the pages it had read, and the
    pages after the last one stored were unread (they get an empty page line now).

    An empty page in text with every page's line was read and found blank (it gets the blank
    mark now), or typed past by hand, which can't be told apart. In text that stops partway, it
    may be a page a failed parse never read with a later one typed in, so it stays empty for
    Retry to read: at worst a blank page is read again."""
    pages = _pages(markdown) if markdown is not None else None
    if not pages or len(pages) > page_count:
        return None
    every_page = len(pages) == page_count
    parts = []
    for number, lines in pages:
        text = "\n".join(lines).strip("\n")
        if text.strip():
            parts.append(f"<!-- page {number} -->\n\n{text}\n")
        elif every_page:
            parts.append(f"<!-- page {number} -->\n\n{_BLANK}\n")
        else:
            parts.append(f"<!-- page {number} -->\n")
    parts.extend(f"<!-- page {number} -->\n" for number in range(len(pages) + 1, page_count + 1))
    return "\n".join(parts)


def _is_whole(markdown: str | None, page_count: int) -> bool:
    pages = _pages(markdown) if markdown is not None else None
    return (
        pages is not None
        and len(pages) == page_count
        and all("\n".join(lines).strip() for _, lines in pages)
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "rulebooks",
        sa.Column(
            "page_errors",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
    )
    op.drop_constraint(op.f(_STATUS_CHECK), "rulebooks", type_="check")
    op.create_check_constraint(op.f(_STATUS_CHECK), "rulebooks", f"status IN ({_NEW_STATUSES})")

    connection = op.get_bind()
    rows = connection.execute(
        sa.text("SELECT id, status, markdown, page_count FROM rulebooks")
    ).all()
    for rulebook_id, status, markdown, page_count in rows:
        converted = _converted(markdown, page_count)
        # A failed parse that left pages unread is incomplete now; failed is kept for a rulebook
        # whose every page is read, so only indexing failed.
        if status == "failed" and not _is_whole(converted, page_count):
            status = "incomplete"
        connection.execute(
            sa.text("UPDATE rulebooks SET markdown = :markdown, status = :status WHERE id = :id"),
            {"markdown": converted, "status": status, "id": rulebook_id},
        )
    # Only a rulebook with all its text is searched.
    connection.execute(
        sa.text(
            "DELETE FROM chunks WHERE rulebook_id IN "
            "(SELECT id FROM rulebooks WHERE status = 'incomplete')"
        )
    )


def downgrade() -> None:
    """Downgrade schema. The Markdown keeps its new form: the blank marks and the empty page
    lines of unread pages stay."""
    op.execute("UPDATE rulebooks SET status = 'failed' WHERE status = 'incomplete'")
    op.drop_constraint(op.f(_STATUS_CHECK), "rulebooks", type_="check")
    op.create_check_constraint(op.f(_STATUS_CHECK), "rulebooks", f"status IN ({_OLD_STATUSES})")
    op.drop_column("rulebooks", "page_errors")
