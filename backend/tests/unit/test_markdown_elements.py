import pytest

from app.db.models import ChunkType
from app.ingestion.chunker import ChunkLimits, TextChunk, chunk_elements
from app.ingestion.elements import Element, ElementKind
from app.ingestion.markdown_elements import (
    has_every_page,
    markdown_to_elements,
    pages_from_start,
    split_pages,
    with_every_page,
    without_unread_end,
)


def test_markdown_to_elements_reads_each_block_on_its_page() -> None:
    markdown = (
        "<!-- page 1 -->\n\n# Setup\n\nPlace the board.\n\n"
        "<!-- page 2 -->\n\n# Trading\n\n- Trade with the bank.\n- Trade with players.\n\n"
        "| Building | Cost |\n|---|---|\n| Road | Brick |\n"
    )

    assert markdown_to_elements(markdown) == [
        Element(ElementKind.HEADING, "Setup", 1),
        Element(ElementKind.PARAGRAPH, "Place the board.", 1),
        Element(ElementKind.HEADING, "Trading", 2),
        Element(ElementKind.LIST_ITEM, "- Trade with the bank.", 2),
        Element(ElementKind.LIST_ITEM, "- Trade with players.", 2),
        Element(ElementKind.TABLE, "| Building | Cost |\n|---|---|\n| Road | Brick |", 2),
    ]


def test_markdown_to_elements_builds_each_heading_path_from_the_levels() -> None:
    markdown = "## Setup\n\n### Market\n\n## Turn\n\n#### Trading\n\n### Bonus\n\n# Variants\n"

    headings = [element.text for element in markdown_to_elements(markdown)]

    assert headings == [
        "Setup",
        "Setup › Market",
        "Turn",
        "Turn › Trading",
        "Turn › Bonus",
        "Variants",
    ]


def test_markdown_to_elements_reads_a_heading_followed_by_text_on_the_next_line() -> None:
    assert markdown_to_elements("## Setup\nPlace the board.\n") == [
        Element(ElementKind.HEADING, "Setup", 1),
        Element(ElementKind.PARAGRAPH, "Place the board.", 1),
    ]


def test_markdown_to_elements_keeps_a_nested_list_with_its_item() -> None:
    markdown = "- Say STOP.\n- Say LAST CHANCE.\n  - Bet won: score your cards.\n  - Bet lost.\n"

    assert markdown_to_elements(markdown) == [
        Element(ElementKind.LIST_ITEM, "- Say STOP.", 1),
        Element(
            ElementKind.LIST_ITEM,
            "- Say LAST CHANCE.\n  - Bet won: score your cards.\n  - Bet lost.",
            1,
        ),
    ]


def test_markdown_to_elements_reads_a_numbered_list() -> None:
    assert markdown_to_elements("1. Roll the dice.\n2. Trade.\n") == [
        Element(ElementKind.LIST_ITEM, "1. Roll the dice.", 1),
        Element(ElementKind.LIST_ITEM, "2. Trade.", 1),
    ]


def test_markdown_to_elements_keeps_a_blockquote_as_a_paragraph() -> None:
    markdown = "> **Example:** Anna rolls a 7.\n>\n> She moves the robber.\n"

    assert markdown_to_elements(markdown) == [
        Element(
            ElementKind.PARAGRAPH, "> **Example:** Anna rolls a 7.\n>\n> She moves the robber.", 1
        )
    ]


def test_markdown_to_elements_reads_a_bold_line_as_a_caption() -> None:
    assert markdown_to_elements("**Odds for Dice Rolls**\n") == [
        Element(ElementKind.CAPTION, "**Odds for Dice Rolls**", 1)
    ]


@pytest.mark.parametrize(
    "text", ["**Example:** Anna rolls a 7.", "**Roads** and **cities**", "**Setup**\n**Trading**"]
)
def test_markdown_to_elements_keeps_a_partly_bold_block_as_a_paragraph(text: str) -> None:
    assert markdown_to_elements(f"{text}\n") == [Element(ElementKind.PARAGRAPH, text, 1)]


def test_markdown_to_elements_splits_a_table_from_the_lines_around_it_with_no_blank_line() -> None:
    markdown = "**Odds for Dice Rolls**\n| Roll | Odds |\n|---|---|\n| 6 & 8 | 14% |\nRoll again.\n"

    assert markdown_to_elements(markdown) == [
        Element(ElementKind.CAPTION, "**Odds for Dice Rolls**", 1),
        Element(ElementKind.TABLE, "| Roll | Odds |\n|---|---|\n| 6 & 8 | 14% |", 1),
        Element(ElementKind.PARAGRAPH, "Roll again.", 1),
    ]


def test_markdown_to_elements_continues_the_section_on_a_page_with_no_heading() -> None:
    markdown = (
        "<!-- page 3 -->\n\n## Setup\n\nPlace the board.\n\n<!-- page 4 -->\n\nShuffle the cards.\n"
    )

    assert markdown_to_elements(markdown) == [
        Element(ElementKind.HEADING, "Setup", 3),
        Element(ElementKind.PARAGRAPH, "Place the board.", 3),
        Element(ElementKind.HEADING, "Setup", 4),
        Element(ElementKind.PARAGRAPH, "Shuffle the cards.", 4),
    ]


def test_markdown_to_elements_joins_a_sentence_cut_by_a_page_break() -> None:
    markdown = (
        "<!-- page 3 -->\n\n## Setup\n\nEach player draws two cards and\n\n"
        "<!-- page 4 -->\n\nplaces one face down.\n\nThen the game starts.\n"
    )

    assert markdown_to_elements(markdown) == [
        Element(ElementKind.HEADING, "Setup", 3),
        Element(
            ElementKind.PARAGRAPH,
            "Each player draws two cards and places one face down.",
            3,
            last_page=4,
        ),
        Element(ElementKind.HEADING, "Setup", 4),
        Element(ElementKind.PARAGRAPH, "Then the game starts.", 4),
    ]


def test_markdown_to_elements_adds_no_path_to_a_page_that_starts_with_a_heading() -> None:
    markdown = "<!-- page 3 -->\n\n## Setup\n\nPlace the board.\n\n<!-- page 4 -->\n\n## Trading\n"

    assert markdown_to_elements(markdown) == [
        Element(ElementKind.HEADING, "Setup", 3),
        Element(ElementKind.PARAGRAPH, "Place the board.", 3),
        Element(ElementKind.HEADING, "Trading", 4),
    ]


def test_markdown_to_elements_continues_the_section_after_a_blank_page() -> None:
    markdown = (
        "<!-- page 3 -->\n\n## Setup\n\nPlace the board.\n\n<!-- page 4 -->\n\n"
        "<!-- page 5 -->\n\nShuffle the cards.\n"
    )

    assert markdown_to_elements(markdown)[2:] == [
        Element(ElementKind.HEADING, "Setup", 5),
        Element(ElementKind.PARAGRAPH, "Shuffle the cards.", 5),
    ]


def test_markdown_to_elements_adds_no_heading_before_the_first_one() -> None:
    markdown = "<!-- page 1 -->\n\nA game for 2 players.\n\n<!-- page 2 -->\n\nAges 8 and up.\n"

    assert markdown_to_elements(markdown) == [
        Element(ElementKind.PARAGRAPH, "A game for 2 players.", 1),
        Element(ElementKind.PARAGRAPH, "Ages 8 and up.", 2),
    ]


def test_markdown_to_elements_returns_nothing_for_no_text() -> None:
    assert markdown_to_elements("<!-- page 1 -->\n\n<!-- page 2 -->\n") == []


def test_markdown_to_elements_gives_the_chunker_one_chunk_per_page_of_a_section() -> None:
    markdown = (
        "<!-- page 3 -->\n\n## Setup\n\n### Market\n\nPlace the board.\n\n"
        "<!-- page 4 -->\n\nShuffle the cards.\n"
    )
    limits = ChunkLimits(
        min_tokens=0, target_tokens=1000, max_tokens=1000, overlap_tokens=0, table_intro_tokens=1000
    )

    chunks = chunk_elements(markdown_to_elements(markdown), lambda text: len(text.split()), limits)

    assert chunks == [
        TextChunk(
            section_path="Setup › Market",
            chunk_type=ChunkType.SECTION,
            page_start=3,
            page_end=3,
            content="Setup › Market\n\nPlace the board.",
        ),
        TextChunk(
            section_path="Setup › Market",
            chunk_type=ChunkType.SECTION,
            page_start=4,
            page_end=4,
            content="Setup › Market\n\nShuffle the cards.",
        ),
    ]


def test_markdown_to_elements_gives_the_chunker_a_tables_caption() -> None:
    markdown = (
        "## Setup\n\nPlace the board.\n\n**Odds for Dice Rolls**\n\n"
        "| Roll | Odds |\n|---|---|\n| 6 & 8 | 14% |\n"
    )
    limits = ChunkLimits(
        min_tokens=0, target_tokens=1000, max_tokens=1000, overlap_tokens=0, table_intro_tokens=1000
    )

    chunks = chunk_elements(markdown_to_elements(markdown), lambda text: len(text.split()), limits)

    assert [chunk.content for chunk in chunks] == [
        "Setup\n\nPlace the board.",
        "Setup\n\n**Odds for Dice Rolls**\n\n| Roll | Odds |\n|---|---|\n| 6 & 8 | 14% |",
    ]


def test_split_pages_returns_each_pages_markdown_by_number() -> None:
    markdown = "<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n\nTrade.\n"

    assert split_pages(markdown) == {1: "\n# Setup\n\n", 2: "\n", 3: "\nTrade.\n"}


def test_split_pages_drops_text_before_the_first_page() -> None:
    assert split_pages("Cover\n\n<!-- page 1 -->\n\nSetup\n") == {1: "\nSetup\n"}


def test_split_pages_cuts_only_where_the_reader_starts_a_page() -> None:
    markdown = "<!-- page 1 -->\n\nRoll. <!-- page 2 -->\n\n<!-- page 3 -->\u00a0\n\nTrade.\n"

    assert split_pages(markdown) == {1: "\nRoll. <!-- page 2 -->\n\n", 3: "\nTrade.\n"}


@pytest.mark.parametrize(
    ("markdown", "pages"),
    [
        ("<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n\nTrade.\n", 3),
        ("<!-- page 1 -->\n\n# Setup\n", 1),
        ("", 0),
        ("# Setup\n", 0),
        ("<!-- page 2 -->\n\n# Setup\n", 0),
        ("<!-- page 1 -->\n\n<!-- page 3 -->\n", 0),
        ("<!-- page 2 -->\n\n<!-- page 1 -->\n", 0),
        ("<!-- page 1 -->\n\n<!-- page 1 -->\n", 0),
    ],
    ids=[
        "pages 1 to 3",
        "page 1",
        "empty",
        "no markers",
        "starting at page 2",
        "page 2 missing",
        "out of order",
        "page 1 twice",
    ],
)
def test_pages_from_start_counts_the_pages_only_when_numbered_1_to_n(
    markdown: str, pages: int
) -> None:
    assert pages_from_start(markdown) == pages


@pytest.mark.parametrize(
    ("line", "starts_a_page"),
    [
        ("<!-- page 2 -->", True),
        ("<!-- page 2 --> ", True),
        ("<!-- page 2 -->\t", True),
        ("<!-- page 2 -->\u00a0", True),
        ("<!-- page 2 -->\r", True),
        ("<!-- page 2 -->\u2028", True),
        ("Roll.\r<!-- page 2 -->", True),
        ("  <!-- page 2 -->", False),
        ("Roll. <!-- page 2 -->", False),
        ("<!-- page 2 --> Roll.", False),
        ("<!-- page  2 -->", False),
    ],
    ids=[
        "alone",
        "trailing space",
        "trailing tab",
        "trailing no-break space",
        "CRLF",
        "line separator",
        "after a lone CR",
        "indented",
        "inside a line",
        "followed by text",
        "two spaces inside",
    ],
)
def test_pages_from_start_counts_a_page_line_only_where_the_reader_starts_a_page(
    line: str, starts_a_page: bool
) -> None:
    markdown = f"<!-- page 1 -->\n\nSetup.\n\n{line}\n\nScoring.\n"

    pages = {element.text: element.page for element in markdown_to_elements(markdown)}

    assert pages["Scoring."] == (2 if starts_a_page else 1)
    assert pages_from_start(markdown) == (2 if starts_a_page else 1)


def test_has_every_page_needs_exactly_the_rulebooks_pages() -> None:
    two_pages = "<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n"

    assert has_every_page(two_pages, 2)
    assert not has_every_page(two_pages, 3)
    assert not has_every_page(two_pages, 1)


SETUP = "<!-- page 1 -->\n\n# Setup\n"
EMPTY_THREE_PAGES = "<!-- page 1 -->\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n"


@pytest.mark.parametrize(
    ("stored", "whole"),
    [
        (None, EMPTY_THREE_PAGES),
        (SETUP, SETUP + "\n<!-- page 2 -->\n\n<!-- page 3 -->\n"),
        (
            SETUP + "\n<!-- page 2 -->\n\n<!-- page 3 -->\n\nScoring.\n",
            SETUP + "\n<!-- page 2 -->\n\n<!-- page 3 -->\n\nScoring.\n",
        ),
        ("<!-- page 2 -->\n\n# Scoring\n", EMPTY_THREE_PAGES),
        (SETUP + "\n<!-- page 2 -->\n\n<!-- page 3 -->\n\n<!-- page 4 -->\n", EMPTY_THREE_PAGES),
    ],
    ids=["none", "page 1 of 3", "every page", "pages out of order", "more pages than the PDF"],
)
def test_with_every_page_adds_an_empty_line_for_each_page_the_parse_did_not_reach(
    stored: str | None, whole: str
) -> None:
    # The pages the parser would resume after, then a line for each page it hasn't written.
    assert with_every_page(stored, 3) == whole
    assert has_every_page(whole, 3)


TYPED_PAGE_2 = SETUP + "\n<!-- page 2 -->\n\nScoring.\n"


@pytest.mark.parametrize(
    ("markdown", "first_unread", "kept"),
    [
        (SETUP + "\n<!-- page 2 -->\n\n<!-- page 3 -->\n", 2, SETUP),
        (TYPED_PAGE_2 + "\n<!-- page 3 -->\n", 2, TYPED_PAGE_2),
        (SETUP + "\n<!-- page 2 -->\n\n<!-- page 3 -->\n\nEnd.\n", 2, None),
        (TYPED_PAGE_2 + "\n<!-- page 3 -->\n\nEnd.", 2, None),
        (SETUP + "\n<!-- page 2 -->\n \t\n<!-- page 3 -->\n", 2, SETUP),
        (EMPTY_THREE_PAGES + "\nEnd.\n", 3, None),
        (EMPTY_THREE_PAGES, 3, "<!-- page 1 -->\n\n<!-- page 2 -->\n"),
        (EMPTY_THREE_PAGES, 1, ""),
    ],
    ids=[
        "nothing typed",
        "the first unread page typed",
        "the last page typed, one before it left empty",
        "every page typed",
        "only whitespace typed",
        "read pages kept empty, the last typed",
        "read pages kept empty, nothing typed",
        "no page read, nothing typed",
    ],
)
def test_without_unread_end_drops_the_empty_pages_at_the_end_that_no_parse_read(
    markdown: str, first_unread: int, kept: str | None
) -> None:
    # None: nothing to drop, so the Markdown comes back as it is.
    assert without_unread_end(markdown, first_unread) == (markdown if kept is None else kept)
