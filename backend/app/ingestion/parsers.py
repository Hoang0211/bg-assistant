"""How ingestion parses a rulebook: the LLM parser, or a fake one in tests."""

from pathlib import Path
from typing import Protocol

from app.config import Settings
from app.ingestion.elements import Element
from app.ingestion.llm_parser import SaveMarkdown, parse_pdf_to_markdown
from app.ingestion.markdown_elements import is_whole, markdown_to_elements, unread_pages
from app.llm.base import LLMProvider, create_llm_provider


class UnreadPagesError(Exception):
    """Raised when a parse ends with pages still unread; why each failed is saved with them."""

    def __init__(self, pages: list[int]) -> None:
        super().__init__(f"pages {pages} couldn't be read")
        self.pages = pages


class RulebookParser(Protocol):
    async def parse(
        self,
        path: Path,
        page_count: int,
        markdown: str | None,
        page_errors: dict[int, str],
        save: SaveMarkdown,
    ) -> list[Element]:
        """Parse a rulebook PDF into elements, or raise if any page is left unread.

        `markdown` and `page_errors` are what's stored with the rulebook; `save` stores the
        Markdown and the page errors as the parse writes them.
        """
        ...


class FakeParser:
    """Returns the same elements for every rulebook and records each call, for tests.

    With `new_markdown`, each parse saves it, as a parse that wrote Markdown would.
    """

    def __init__(self, elements: list[Element], new_markdown: str | None = None) -> None:
        self._elements = elements
        self._new_markdown = new_markdown
        self.calls: list[tuple[Path, str | None]] = []  # the path and the stored Markdown

    async def parse(
        self,
        path: Path,
        page_count: int,
        markdown: str | None,
        page_errors: dict[int, str],
        save: SaveMarkdown,
    ) -> list[Element]:
        self.calls.append((path, markdown))
        if self._new_markdown is not None:
            await save(self._new_markdown, {})
        return self._elements


class LlmParser:
    """A vision model that writes each page as Markdown; a stored copy with every page read is
    reused for free, and only the pages it has unread are sent to the model.

    Without a provider, it creates one on the first parse that calls the model, so the app
    starts without an API key, and only a rulebook that needs the model fails without one.
    """

    def __init__(self, settings: Settings, llm: LLMProvider | None = None) -> None:
        self._settings = settings
        self._llm = llm

    async def parse(
        self,
        path: Path,
        page_count: int,
        markdown: str | None,
        page_errors: dict[int, str],
        save: SaveMarkdown,
    ) -> list[Element]:
        if markdown is not None and is_whole(markdown, page_count):
            return markdown_to_elements(markdown)

        if self._llm is None:
            self._llm = create_llm_provider(self._settings)
        new_markdown = await parse_pdf_to_markdown(
            path, page_count, self._llm, self._settings, save, markdown, page_errors
        )
        if unread := unread_pages(new_markdown):
            raise UnreadPagesError(unread)
        return markdown_to_elements(new_markdown)

    async def aclose(self) -> None:
        """Close the provider, if there is one; none is created just to be closed."""
        if self._llm is not None:
            await self._llm.aclose()
