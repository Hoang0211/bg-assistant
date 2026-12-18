from pathlib import Path

import pytest
from pydantic import SecretStr

from app.config import Settings, get_settings
from app.ingestion.elements import Element, ElementKind
from app.ingestion.parsers import LlmParser, UnreadPagesError
from app.llm.base import Completion, Usage
from app.llm.fake import FakeLLMProvider
from app.llm.scripted import FAKE_PAGE
from tests.helpers import SavedMarkdown, make_pdf

MARKDOWN = "<!-- page 1 -->\n\n# Setup\n\nRoll the dice.\n"
PAGE_2_UNREAD = f"{MARKDOWN}\n<!-- page 2 -->\n"
ELEMENTS = [
    Element(ElementKind.HEADING, "Setup", 1),
    Element(ElementKind.PARAGRAPH, "Roll the dice.", 1),
]

# Settings that would make the OpenAI provider, which refuses to be created without a key.
NO_KEY = Settings(llm_provider="openai", openai_api_key=SecretStr(""))


async def test_llm_parser_writes_new_markdown_with_the_model_and_saves_it(
    tmp_path: Path,
) -> None:
    path = tmp_path / "rules.pdf"
    path.write_bytes(make_pdf(1))
    llm = FakeLLMProvider(["# Setup\n\nRoll the dice."])
    saved = SavedMarkdown()

    elements = await LlmParser(get_settings(), llm).parse(path, 1, None, {}, saved)

    assert elements == ELEMENTS
    assert saved.copies == [MARKDOWN]
    assert len(llm.calls) == 1


async def test_llm_parser_calls_the_model_with_its_own_settings(tmp_path: Path) -> None:
    path = tmp_path / "rules.pdf"
    path.write_bytes(make_pdf(1))
    llm = FakeLLMProvider(["# Setup"])
    settings = Settings(parser_model="parser", parser_max_output_tokens=123)

    await LlmParser(settings, llm).parse(path, 1, None, {}, SavedMarkdown())

    assert [(call.model, call.max_output_tokens) for call in llm.calls] == [("parser", 123)]


async def test_llm_parser_reuses_stored_markdown_with_every_page_without_the_model(
    tmp_path: Path,
) -> None:
    llm = FakeLLMProvider([])
    saved = SavedMarkdown()

    # No PDF at the path: a stored copy means the pages aren't even rendered.
    elements = await LlmParser(get_settings(), llm).parse(
        tmp_path / "missing.pdf", 1, MARKDOWN, {}, saved
    )

    assert elements == ELEMENTS
    assert saved.copies == []  # nothing new to store
    assert llm.calls == []


async def test_llm_parser_reads_only_the_unread_pages_of_stored_markdown(
    tmp_path: Path,
) -> None:
    path = tmp_path / "rules.pdf"
    path.write_bytes(make_pdf(2))
    llm = FakeLLMProvider(["# Scoring\n\nMost points wins."])
    whole = f"{MARKDOWN}\n<!-- page 2 -->\n\n# Scoring\n\nMost points wins.\n"
    saved = SavedMarkdown()

    elements = await LlmParser(get_settings(), llm).parse(
        path, 2, PAGE_2_UNREAD, {2: "an old reason"}, saved
    )

    assert elements == [
        *ELEMENTS,
        Element(ElementKind.HEADING, "Scoring", 2),
        Element(ElementKind.PARAGRAPH, "Most points wins.", 2),
    ]
    assert saved.copies == [whole]
    assert saved.errors == [{}]  # page 2's reason goes once it's read
    assert len(llm.calls) == 1


async def test_llm_parser_raises_when_pages_are_left_unread(tmp_path: Path) -> None:
    path = tmp_path / "rules.pdf"
    path.write_bytes(make_pdf(3))
    cut_off = Completion("# Setup", complete=False, usage=Usage(0, 0, 0, 0))
    llm = FakeLLMProvider([cut_off, "# Turns", cut_off])
    saved = SavedMarkdown()

    with pytest.raises(UnreadPagesError, match=r"pages \[1, 3\] couldn't be read") as raised:
        await LlmParser(get_settings(), llm).parse(path, 3, None, {}, saved)

    assert raised.value.pages == [1, 3]
    assert saved.errors[-1].keys() == {1, 3}  # each page's reason is saved before the raise


async def test_llm_parser_reads_stored_markdown_without_an_api_key(tmp_path: Path) -> None:
    elements = await LlmParser(NO_KEY).parse(
        tmp_path / "missing.pdf", 1, MARKDOWN, {}, SavedMarkdown()
    )

    assert elements == ELEMENTS


@pytest.mark.parametrize("stored", [None, PAGE_2_UNREAD], ids=["no markdown", "page 2 unread"])
async def test_llm_parser_needs_an_api_key_only_to_call_the_model(
    tmp_path: Path, stored: str | None
) -> None:
    path = tmp_path / "rules.pdf"
    path.write_bytes(make_pdf(2))

    with pytest.raises(RuntimeError, match="OPENAI_API_KEY"):
        await LlmParser(NO_KEY).parse(path, 2, stored, {}, SavedMarkdown())


async def test_llm_parser_with_the_fake_provider_writes_its_page_for_every_page(
    tmp_path: Path,
) -> None:
    # As the end-to-end tests run the app: no API key, and every upload is ingested.
    path = tmp_path / "rules.pdf"
    path.write_bytes(make_pdf(2))
    saved = SavedMarkdown()

    elements = await LlmParser(Settings(llm_provider="fake")).parse(path, 2, None, {}, saved)

    assert elements == [
        Element(ElementKind.HEADING, "Rules", 1),
        Element(ElementKind.PARAGRAPH, "The fake model's text for this page.", 1),
        Element(ElementKind.HEADING, "Rules", 2),
        Element(ElementKind.PARAGRAPH, "The fake model's text for this page.", 2),
    ]
    assert saved.copies[-1] == (
        f"<!-- page 1 -->\n\n{FAKE_PAGE}\n\n<!-- page 2 -->\n\n{FAKE_PAGE}\n"
    )


async def test_llm_parser_aclose_closes_its_provider() -> None:
    llm = FakeLLMProvider([])

    await LlmParser(get_settings(), llm).aclose()

    assert llm.closed


async def test_llm_parser_aclose_creates_no_provider_to_close() -> None:
    # Creating the OpenAI provider without a key would raise.
    await LlmParser(NO_KEY).aclose()
