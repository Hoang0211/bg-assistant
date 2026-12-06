"""Where the chat graph keeps each conversation's state between messages: LangGraph's Postgres
checkpointer, in the app's database, in tables of its own.

Alembic's env.py creates those tables after our migrations, so `just migrate` and the backend
container's start ready the database for both, and starting the app needs no database. Alembic's
autogenerate leaves them out, since our models don't describe them.
"""

from typing import Any

from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from psycopg import AsyncConnection
from psycopg.rows import DictRow, dict_row
from psycopg_pool import AsyncConnectionPool
from sqlalchemy import make_url

from app.config import Settings

# The tables the checkpointer creates.
CHECKPOINT_TABLES = frozenset(
    {"checkpoints", "checkpoint_blobs", "checkpoint_writes", "checkpoint_migrations"}
)

# How the checkpointer needs its connections: each statement committed at once, rows as dicts,
# and no prepared statements.
_CONNECTION: dict[str, Any] = {"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row}
_Connection = AsyncConnection[DictRow]


def checkpoint_url(database_url: str) -> str:
    """The app's database URL as psycopg reads it, without SQLAlchemy's "+psycopg" driver name."""
    url = make_url(database_url).set(drivername="postgresql")
    return url.render_as_string(hide_password=False)


async def create_checkpoint_tables(database_url: str) -> None:
    """Create the checkpointer's tables, or update them for a newer LangGraph; it adds only
    what's missing, so running it again is safe."""
    async with await _Connection.connect(
        checkpoint_url(database_url), autocommit=True, prepare_threshold=0, row_factory=dict_row
    ) as connection:
        await AsyncPostgresSaver(connection).setup()


def create_checkpoint_pool(settings: Settings) -> AsyncConnectionPool[_Connection]:
    """The checkpointer's connections, for the caller to open and close.

    None is made until a chat needs one, and each is checked before it's handed out, so after the
    database restarts the pool connects again instead of failing every chat.
    """
    return AsyncConnectionPool(
        checkpoint_url(settings.database_url),
        connection_class=_Connection,
        min_size=0,
        max_size=settings.checkpoint_pool_size,
        kwargs=_CONNECTION,
        check=AsyncConnectionPool[_Connection].check_connection,
        open=False,
    )
