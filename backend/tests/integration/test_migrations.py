import pytest
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import NullPool

from alembic import command
from app.chat.checkpointer import CHECKPOINT_TABLES
from app.config import get_settings


def test_migrations_match_the_models(database_url: str) -> None:
    # The database also has the checkpointer's tables (below), which the check must leave out.
    alembic_config = Config("alembic.ini")
    alembic_config.set_main_option("sqlalchemy.url", database_url)
    command.check(alembic_config)


async def test_migrations_create_the_chat_checkpointers_tables(db_engine: AsyncEngine) -> None:
    async with db_engine.connect() as connection:
        tables = await connection.run_sync(lambda sync: set(inspect(sync).get_table_names()))

    assert tables >= CHECKPOINT_TABLES


def test_migrations_read_a_percent_escaped_url_from_the_settings(
    database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    # %74 is "t": the test server's password "test", written the way a password with a special
    # character has to be (the @ in "p@ss" as %40).
    escaped = database_url.replace(":test@", ":%74est@")
    assert escaped != database_url
    monkeypatch.setenv("DATABASE_URL", escaped)
    get_settings.cache_clear()
    try:
        # With no URL in its config, env.py takes the settings' DATABASE_URL, as just migrate does.
        # The database is already at head, so this only connects and checks.
        command.upgrade(Config("alembic.ini"), "head")
    finally:
        get_settings.cache_clear()


# Before the page errors migration, a parse stored only the pages it had read; page 2 here is
# empty: read and found blank, or, in text that stops partway, perhaps never read and typed past.
_READ_1_AND_2 = "<!-- page 1 -->\n\nA.\n\n<!-- page 2 -->\n"
_WHOLE = f"{_READ_1_AND_2}\n<!-- page 3 -->\n\nC.\n"


@pytest.mark.parametrize(
    ("status", "markdown", "new_status", "new_markdown", "chunk_kept"),
    [
        (
            "ready",
            _WHOLE,
            "ready",
            "<!-- page 1 -->\n\nA.\n\n<!-- page 2 -->\n\n<!-- blank -->\n\n<!-- page 3 -->\n\nC.\n",
            True,
        ),
        (
            "failed",
            _WHOLE,
            "failed",
            "<!-- page 1 -->\n\nA.\n\n<!-- page 2 -->\n\n<!-- blank -->\n\n<!-- page 3 -->\n\nC.\n",
            True,
        ),
        (
            "failed",
            _READ_1_AND_2,
            "incomplete",
            "<!-- page 1 -->\n\nA.\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n",
            False,
        ),
        ("failed", None, "incomplete", None, False),
        ("failed", "<!-- page 2 -->\n\nB.\n", "incomplete", None, False),
        ("failed", f"{_WHOLE}\n<!-- page 4 -->\n\nD.\n", "incomplete", None, False),
        ("uploaded", None, "uploaded", None, True),
    ],
    ids=[
        "ready",
        "failed to index",
        "failed on page 3, its empty page left for Retry",
        "failed before page 1",
        "page lines not from 1",
        "more page lines than pages",
        "uploaded",
    ],
)
def test_page_errors_migration_converts_each_rulebooks_text_and_status(
    database_url: str,
    status: str,
    markdown: str | None,
    new_status: str,
    new_markdown: str | None,
    chunk_kept: bool,
) -> None:
    config = Config("alembic.ini")
    config.set_main_option("sqlalchemy.url", database_url)
    engine = create_engine(database_url, poolclass=NullPool)
    command.downgrade(config, "3e8a51c7d2f4")
    try:
        with engine.begin() as connection:
            game_id = connection.scalar(
                text("INSERT INTO games (name) VALUES ('Migrated') RETURNING id")
            )
            rulebook_id = connection.scalar(
                text(
                    "INSERT INTO rulebooks (game_id, filename, storage_path, page_count, sha256, "
                    "status, markdown) VALUES (:game_id, 'r.pdf', 'r.pdf', 3, :sha256, :status, "
                    ":markdown) RETURNING id"
                ),
                {"game_id": game_id, "sha256": "m" * 64, "status": status, "markdown": markdown},
            )
            connection.execute(
                text(
                    "INSERT INTO chunks (rulebook_id, game_id, section_path, chunk_type, "
                    "page_start, page_end, content, embedding) VALUES (:rulebook_id, :game_id, "
                    "'Rules', 'section', 1, 1, 'A.', :embedding)"
                ),
                {"rulebook_id": rulebook_id, "game_id": game_id, "embedding": str([0.1] * 768)},
            )

        command.upgrade(config, "head")

        with engine.connect() as connection:
            row = connection.execute(
                text("SELECT status, markdown, page_errors FROM rulebooks WHERE id = :id"),
                {"id": rulebook_id},
            ).one()
            chunks = connection.scalar(
                text("SELECT count(*) FROM chunks WHERE rulebook_id = :id"), {"id": rulebook_id}
            )
        assert tuple(row) == (new_status, new_markdown, {})
        assert chunks == (1 if chunk_kept else 0)
    finally:
        command.upgrade(config, "head")
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM games WHERE name = 'Migrated'"))
        engine.dispose()
