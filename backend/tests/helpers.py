import uuid
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import pymupdf
from httpx2 import AsyncClient
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.runtime import Runtime
from langgraph.types import Command
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.checkpointer import create_checkpoint_pool
from app.chat.graph import ChatGraph, build_graph
from app.chat.state import ChatContext, ChatState
from app.chat.streaming import ChatEvent, stream_events
from app.config import Settings, get_settings
from app.db.models import Chunk, ChunkType, Game, Rulebook, RulebookStatus
from app.ingestion.elements import Element
from app.ingestion.embedder import FakeEmbedder
from app.ingestion.llm_parser import SaveMarkdown
from app.ingestion.parsers import RulebookParser
from app.llm.base import ChatReply, LLMProvider, ToolCall, Usage
from app.retrieval.recommend import RecommendationFilter
from app.retrieval.reranker import Reranker


class SavedMarkdown:
    """A parser's `save`, recording each copy of the Markdown and of the page errors it's given,
    in order."""

    def __init__(self) -> None:
        self.copies: list[str] = []
        self.errors: list[dict[int, str]] = []

    async def __call__(self, markdown: str, page_errors: dict[int, str]) -> None:
        self.copies.append(markdown)
        self.errors.append(dict(page_errors))


class FailingParser:
    """A parser whose every parse fails with the given error."""

    def __init__(self, error: Exception) -> None:
        self._error = error

    async def parse(
        self,
        path: Path,
        page_count: int,
        markdown: str | None,
        page_errors: dict[int, str],
        save: SaveMarkdown,
    ) -> list[Element]:
        raise self._error


class DeletingParser:
    """Deletes the rulebook as its parse starts, as a DELETE request could, then parses it with
    the parser given."""

    def __init__(
        self,
        sessionmaker: async_sessionmaker[AsyncSession],
        rulebook_id: int,
        parser: RulebookParser,
    ) -> None:
        self._sessionmaker = sessionmaker
        self._rulebook_id = rulebook_id
        self._parser = parser

    async def parse(
        self,
        path: Path,
        page_count: int,
        markdown: str | None,
        page_errors: dict[int, str],
        save: SaveMarkdown,
    ) -> list[Element]:
        async with self._sessionmaker() as session:
            await session.execute(delete(Rulebook).where(Rulebook.id == self._rulebook_id))
            await session.commit()
        return await self._parser.parse(path, page_count, markdown, page_errors, save)


def make_pdf(pages: int, **save_options: object) -> bytes:
    doc = pymupdf.open()  # type: ignore[no-untyped-call]
    for _ in range(pages):
        doc.new_page()
    data: bytes = doc.tobytes(**save_options)  # type: ignore[no-untyped-call]
    return data


def add_text_page(
    doc: pymupdf.Document,
    heading: str,
    paragraphs: list[str],
    bullets: list[str] | None = None,
    header: str | None = None,
    page_number: int | None = None,
) -> pymupdf.Page:
    page = doc.new_page()
    if header is not None:
        page.insert_text((72, 40), header, fontsize=8)
    page.insert_text((72, 72), heading, fontsize=20, fontname="hebo")
    y = 92
    for paragraph in paragraphs:
        box = pymupdf.Rect(72, y, 523, y + 60)  # type: ignore[no-untyped-call]
        space_left = page.insert_textbox(box, paragraph, fontsize=11)
        assert space_left >= 0, f"paragraph too long for its box: {paragraph!r}"
        y += 60
    for bullet in bullets or []:
        page.insert_text((90, y), f"\u2022 {bullet}", fontsize=11)
        y += 18
    if page_number is not None:
        page.insert_text((290, 800), str(page_number), fontsize=9)
    return page


def wanted(**asked: Any) -> RecommendationFilter:
    """A recommendation request for what's given, with nothing else asked for."""
    nothing: dict[str, Any] = {
        "players": None,
        "max_play_time": None,
        "youngest_age": None,
        "genres": [],
        "mood": [],
        "include_expansions": False,
    }
    return RecommendationFilter(**{**nothing, **asked})


class RecordingReranker:
    """Scores each text from `scores` (0 if it isn't there) and records each call."""

    def __init__(self, scores: dict[str, float] | None = None) -> None:
        self.scores = scores or {}
        self.calls: list[tuple[str, list[str]]] = []

    def score(self, query: str, texts: list[str]) -> list[float]:
        self.calls.append((query, texts))
        return [self.scores.get(text, 0.0) for text in texts]


def chat_context(
    llm: LLMProvider,
    sessionmaker: async_sessionmaker[AsyncSession] | None = None,
    settings: Settings | None = None,
    reranker: Reranker | None = None,
) -> ChatContext:
    """What a chat run is given, with the fake embedder, no reranker and the test settings
    unless others are given.

    Without a sessionmaker the sessions are bound to nothing, for runs that never open one.
    """
    return ChatContext(
        settings or get_settings(),
        llm,
        sessionmaker or async_sessionmaker(),
        FakeEmbedder(),
        reranker,
    )


def chat_runtime(
    llm: LLMProvider,
    sessionmaker: async_sessionmaker[AsyncSession] | None = None,
    stream: list[Any] | None = None,
    settings: Settings | None = None,
    reranker: Reranker | None = None,
) -> Runtime[ChatContext]:
    """What a chat node gets in a run: the chat context and the custom stream."""
    return Runtime(
        context=chat_context(llm, sessionmaker, settings, reranker),
        stream_writer=(stream if stream is not None else []).append,
    )


@asynccontextmanager
async def postgres_graph(database_url: str) -> AsyncGenerator[ChatGraph, None]:
    """The chat graph saving to Postgres on a pool of its own, as one run of the backend has it.

    The checkpointer writes through its own connections, so nothing it saves is rolled back: each
    test uses thread ids of its own.
    """
    settings = get_settings().model_copy(update={"database_url": database_url})
    async with create_checkpoint_pool(settings) as pool:
        yield build_graph(AsyncPostgresSaver(pool))


async def chat_events(
    graph: ChatGraph, run: ChatState | Command[str], context: ChatContext
) -> list[ChatEvent]:
    """Every event of one run of the conversation, in order."""
    config: RunnableConfig = {"configurable": {"thread_id": "conversation-1"}}
    return [event async for event in stream_events(graph, run, config, context)]


def tool_reply(name: str, call_id: str = "call_1", **arguments: Any) -> ChatReply:
    """A scripted chat reply that calls one tool."""
    return ChatReply("", True, Usage(0, 0, 0, 0), [ToolCall(call_id, name, arguments)])


async def add_game(db_session: AsyncSession, name: str, base: Game | None = None) -> Game:
    game = Game(name=name, is_expansion=base is not None, base_game_id=base.id if base else None)
    db_session.add(game)
    await db_session.flush()
    return game


async def add_rulebook(
    db_session: AsyncSession,
    game: Game,
    status: RulebookStatus = RulebookStatus.READY,
    chunks: list[str] | None = None,
) -> Rulebook:
    """A rulebook with a chunk of each text, all on page 3 under "Rules"."""
    rulebook = Rulebook(
        game_id=game.id,
        filename=f"{game.name}.pdf",
        storage_path=f"{game.name}.pdf",
        page_count=10,
        sha256=uuid.uuid4().hex * 2,
        status=status,
    )
    db_session.add(rulebook)
    await db_session.flush()
    for content in chunks or []:
        db_session.add(
            Chunk(
                rulebook_id=rulebook.id,
                game_id=game.id,
                section_path="Rules",
                chunk_type=ChunkType.SECTION,
                page_start=3,
                page_end=3,
                content=content,
                embedding=FakeEmbedder().embed_query(content),
            )
        )
    await db_session.flush()
    return rulebook


async def post_game(client: AsyncClient, **fields: object) -> dict[str, Any]:
    response = await client.post("/api/games", json={"name": "Game", **fields})
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body
