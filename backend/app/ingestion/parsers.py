"""How ingestion parses a rulebook: the LLM parser, or a fake one in tests."""

from pathlib import Path
from typing import Protocol

from app.config import Settings
from app.ingestion.elements import Element
from app.ingestion.llm_parser import SaveMarkdown, parse_pdf_to_markdown
from app.ingestion.markdown_elements import has_every_page, markdown_to_elements
from app.llm.base import LLMProvider, create_llm_provider


class RulebookParser(Protocol):
    async def parse(
        self, path: Path, page_count: int, markdown: str | None, save: SaveMarkdown
    ) -> list[Element]:
        """Parse a rulebook PDF into elements.

        `markdown` is the copy stored with the rulebook, if any; `save` stores any Markdown the
        parse writes.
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
        self, path: Path, page_count: int, markdown: str | None, save: SaveMarkdown
    ) -> list[Element]:
        self.calls.append((path, markdown))
        if self._new_markdown is not None:
            await save(self._new_markdown)
        return self._elements


class LlmParser:
    """A vision model that writes each page as Markdown; a stored copy with every page is reused
    for free, and one from a parse stopped partway is finished from its first missing page.

    Without a provider, it creates one on the first parse that calls the model, so the app
    starts without an API key, and only a rulebook that needs the model fails without one.
    """

    def __init__(self, settings: Settings, llm: LLMProvider | None = None) -> None:
        self._settings = settings
        self._llm = llm

    async def parse(
        self, path: Path, page_count: int, markdown: str | None, save: SaveMarkdown
    ) -> list[Element]:
        if markdown is not None and has_every_page(markdown, page_count):
            return markdown_to_elements(markdown)

        if self._llm is None:
            self._llm = create_llm_provider(self._settings)
        new_markdown = await parse_pdf_to_markdown(
            path, page_count, self._llm, self._settings, save, stored=markdown
        )
        return markdown_to_elements(new_markdown)

    async def aclose(self) -> None:
        """Close the provider, if there is one; none is created just to be closed."""
        if self._llm is not None:
            await self._llm.aclose()
