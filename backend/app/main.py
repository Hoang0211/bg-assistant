import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager, suppress
from functools import partial

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

from app.api import chat, games, health, rulebooks
from app.api.error_handlers import register_error_handlers
from app.chat.checkpointer import create_checkpoint_pool
from app.chat.graph import build_graph
from app.chat.state import ChatContext
from app.config import get_settings
from app.db.session import create_db_engine, create_sessionmaker
from app.ingestion.embedder import BgeEmbedder, LazyEmbedder
from app.ingestion.jobs import IngestionWorker
from app.ingestion.parsers import LlmParser
from app.log_setup import configure_logging
from app.retrieval.reranker import create_reranker
from app.tracing import configure_tracing

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Run startup work before the app serves requests, and cleanup after it stops."""
    configure_logging()
    settings = get_settings()
    configure_tracing(settings)
    settings.upload_dir.mkdir(parents=True, exist_ok=True)

    app.state.engine = create_db_engine(settings)
    app.state.sessionmaker = create_sessionmaker(app.state.engine)

    # The chat graph, saving each conversation's state through the checkpointer's pool, which
    # connects only when a chat needs it.
    app.state.checkpoint_pool = create_checkpoint_pool(settings)
    await app.state.checkpoint_pool.open()
    app.state.graph = build_graph(AsyncPostgresSaver(app.state.checkpoint_pool))

    # One embedder for ingestion and the chat's searches, loaded on its first use.
    app.state.embedder = LazyEmbedder(partial(BgeEmbedder, settings.embedding_model))
    # The chat's reranker, also loaded on its first use.
    app.state.reranker = create_reranker(settings)
    # Made by the first chat request, with its LLM provider.
    app.state.chat_context = None
    parser = LlmParser(settings)
    worker = IngestionWorker(
        app.state.sessionmaker, settings.upload_dir, parser, app.state.embedder
    )
    app.state.ingestion_worker = worker
    worker_task: asyncio.Task[None] | None = None
    if settings.run_ingestion_worker:
        try:
            await worker.requeue_unfinished()
        except Exception:
            # The app still starts without a database; the health check reports it.
            logger.exception("could not queue the unfinished rulebooks")
        worker_task = asyncio.create_task(worker.run())

    yield

    if worker_task is not None:
        worker_task.cancel()
        with suppress(asyncio.CancelledError):
            await worker_task
    await parser.aclose()
    chat_context: ChatContext | None = app.state.chat_context
    if chat_context is not None:
        await chat_context.llm.aclose()
    await app.state.checkpoint_pool.close()
    await app.state.engine.dispose()


app = FastAPI(title="Board Game Assistant API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
    # pdf.js reads these to load a PDF in ranges; hidden from it, it downloads the whole file.
    expose_headers=["Accept-Ranges", "Content-Range"],
)

app.include_router(health.router, prefix="/api")
app.include_router(games.router, prefix="/api")
app.include_router(rulebooks.router, prefix="/api")
app.include_router(chat.router, prefix="/api")

register_error_handlers(app)
