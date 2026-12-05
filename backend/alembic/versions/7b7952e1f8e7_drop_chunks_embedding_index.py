"""drop chunks embedding index

Revision ID: 7b7952e1f8e7
Revises: 9c4d01ccb8e6
Create Date: 2026-11-22 20:47:36.197331

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7b7952e1f8e7"
down_revision: str | Sequence[str] | None = "9c4d01ccb8e6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    # No query used the HNSW index: every vector search is scoped to a few games and kept exact.
    op.drop_index("ix_chunks_embedding", table_name="chunks", postgresql_using="hnsw")


def downgrade() -> None:
    """Downgrade schema."""
    op.create_index(
        "ix_chunks_embedding",
        "chunks",
        ["embedding"],
        unique=False,
        postgresql_using="hnsw",
        postgresql_ops={"embedding": "vector_cosine_ops"},
    )
