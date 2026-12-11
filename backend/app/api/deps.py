from collections.abc import AsyncIterator
from pathlib import Path
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.graph import ChatGraph
from app.chat.state import ChatContext
from app.config import get_settings
from app.db.session import database_is_reachable
from app.ingestion.jobs import IngestionWorker
from app.llm.base import create_llm_provider


async def get_database_reachable(request: Request) -> bool:
    """Dependency: whether the app's database is reachable right now."""
    return await database_is_reachable(request.app.state.engine)


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    """Open a database session for one request and close it afterwards."""
    async with request.app.state.sessionmaker() as session:
        yield session


SessionDep = Annotated[AsyncSession, Depends(get_session)]


def get_upload_dir() -> Path:
    """Dependency: the folder where rulebook PDFs are stored."""
    return get_settings().upload_dir


UploadDirDep = Annotated[Path, Depends(get_upload_dir)]


def get_ingestion_worker(request: Request) -> IngestionWorker:
    """Dependency: the background worker that ingests uploaded rulebooks."""
    worker: IngestionWorker = request.app.state.ingestion_worker
    return worker


IngestionWorkerDep = Annotated[IngestionWorker, Depends(get_ingestion_worker)]


def get_chat_graph(request: Request) -> ChatGraph:
    """Dependency: the chat graph, saving each conversation's state in Postgres."""
    graph: ChatGraph = request.app.state.graph
    return graph


ChatGraphDep = Annotated[ChatGraph, Depends(get_chat_graph)]


def get_chat_context(request: Request) -> ChatContext:
    """Dependency: what every chat run is given. Its LLM provider is created on the first chat,
    so the app starts without an OpenAI key."""
    state = request.app.state
    if state.chat_context is None:
        settings = get_settings()
        llm = create_llm_provider(settings)
        state.chat_context = ChatContext(
            settings, llm, state.sessionmaker, state.embedder, state.reranker
        )
    context: ChatContext = state.chat_context
    return context


ChatContextDep = Annotated[ChatContext, Depends(get_chat_context)]
