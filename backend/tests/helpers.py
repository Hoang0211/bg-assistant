from pathlib import Path
from typing import Any

import pymupdf
from httpx2 import AsyncClient
from langgraph.runtime import Runtime
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.state import ChatContext
from app.config import get_settings
from app.db.models import Rulebook
from app.ingestion.elements import Element
from app.ingestion.parsers import FakeParser, ParsedRulebook
from app.llm.base import LLMProvider
from app.retrieval.recommend import RecommendationFilter


class FailingParser:
    """A parser whose every parse fails with the given error."""

    def __init__(self, error: Exception) -> None:
        self._error = error

    async def parse(self, path: Path, page_count: int, markdown: str | None) -> ParsedRulebook:
        raise self._error


class DeletingParser(FakeParser):
    """A fake parser that deletes the rulebook while it parses, as a DELETE request could."""

    def __init__(
        self,
        sessionmaker: async_sessionmaker[AsyncSession],
        rulebook_id: int,
        elements: list[Element],
        new_markdown: str | None = None,
    ) -> None:
        super().__init__(elements, new_markdown)
        self._sessionmaker = sessionmaker
        self._rulebook_id = rulebook_id

    async def parse(self, path: Path, page_count: int, markdown: str | None) -> ParsedRulebook:
        async with self._sessionmaker() as session:
            await session.execute(delete(Rulebook).where(Rulebook.id == self._rulebook_id))
            await session.commit()
        return await super().parse(path, page_count, markdown)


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


def chat_runtime(
    llm: LLMProvider,
    sessionmaker: async_sessionmaker[AsyncSession] | None = None,
    stream: list[Any] | None = None,
) -> Runtime[ChatContext]:
    """What a chat node gets in a run: the settings, the LLM, sessions and the custom stream.

    Without a sessionmaker the sessions are bound to nothing, for nodes that never open one.
    """
    return Runtime(
        context=ChatContext(get_settings(), llm, sessionmaker or async_sessionmaker()),
        stream_writer=(stream if stream is not None else []).append,
    )


async def post_game(client: AsyncClient, **fields: object) -> dict[str, Any]:
    response = await client.post("/api/games", json={"name": "Game", **fields})
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body
