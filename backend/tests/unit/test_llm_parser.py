import logging
from pathlib import Path

import pymupdf
import pytest

from app.config import Settings, get_settings
from app.ingestion.llm_parser import TooManyPageErrorsError, parse_pdf_to_markdown
from app.ingestion.markdown_elements import unread_pages
from app.ingestion.pdf_info import render_page
from app.llm.base import Completion, ImagePart, RequestRefusedError, Usage
from app.llm.fake import FakeLLMProvider
from tests.helpers import SavedMarkdown, add_text_page

SETTINGS = get_settings()

FIRST_PAGE = "<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n"
SECOND_PAGE = "<!-- page 1 -->\n\n<!-- page 2 -->\n\n# Scoring\n"
BOTH_PAGES = "<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n\n# Scoring\n"
CAP = SETTINGS.parser_max_output_tokens
CUT_OFF = Completion("# Setup\n\nEach player", complete=False, usage=Usage(3000, 0, CAP, 0))
CUT_OFF_REASON = f"the reply was cut off at {CAP} output tokens"
EMPTY_PAGES = "<!-- page 1 -->\n\n<!-- page 2 -->\n"
THREE_PAGES_2_READ = "<!-- page 1 -->\n\n<!-- page 2 -->\n\nRead.\n\n<!-- page 3 -->\n"
EMPTY_THREE_PAGES = "<!-- page 1 -->\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n"


def _pdf(tmp_path: Path, titles: list[str]) -> Path:
    doc = pymupdf.open()  # type: ignore[no-untyped-call]
    for title in titles:
        add_text_page(doc, title, [f"The {title.lower()} rules."])
    path = tmp_path / "rules.pdf"
    doc.save(path)  # type: ignore[no-untyped-call]
    return path


def _two_page_pdf(tmp_path: Path) -> Path:
    return _pdf(tmp_path, ["Setup", "Scoring"])


def _three_page_pdf(tmp_path: Path) -> Path:
    return _pdf(tmp_path, ["Setup", "Turns", "Scoring"])


async def test_parse_pdf_to_markdown_writes_each_page_after_its_marker(tmp_path: Path) -> None:
    llm = FakeLLMProvider(["# Setup\n\nEach player takes 5 cards.\n", "# Scoring"])

    markdown = await parse_pdf_to_markdown(
        _two_page_pdf(tmp_path), 2, llm, SETTINGS, SavedMarkdown()
    )

    assert markdown == (
        "<!-- page 1 -->\n\n# Setup\n\nEach player takes 5 cards.\n\n<!-- page 2 -->\n\n# Scoring\n"
    )


@pytest.mark.parametrize(
    "reply", ["```markdown\n# Setup\n\nRoll.\n```", "```\n# Setup\n\nRoll.\n```\n"]
)
async def test_parse_pdf_to_markdown_removes_a_code_fence_around_a_reply(
    tmp_path: Path, reply: str
) -> None:
    llm = FakeLLMProvider([reply, "# Scoring"])

    markdown = await parse_pdf_to_markdown(
        _two_page_pdf(tmp_path), 2, llm, SETTINGS, SavedMarkdown()
    )

    assert markdown == "<!-- page 1 -->\n\n# Setup\n\nRoll.\n\n<!-- page 2 -->\n\n# Scoring\n"


async def test_parse_pdf_to_markdown_keeps_a_code_fence_inside_a_reply(tmp_path: Path) -> None:
    reply = "# Setup\n\n```\nnot the whole reply\n```\n\nRoll."
    llm = FakeLLMProvider([reply, "# Scoring"])

    markdown = await parse_pdf_to_markdown(
        _two_page_pdf(tmp_path), 2, llm, SETTINGS, SavedMarkdown()
    )

    assert markdown == f"<!-- page 1 -->\n\n{reply}\n\n<!-- page 2 -->\n\n# Scoring\n"


async def test_parse_pdf_to_markdown_marks_a_page_with_no_text_blank(tmp_path: Path) -> None:
    llm = FakeLLMProvider(["# Setup", " \n"])

    markdown = await parse_pdf_to_markdown(
        _two_page_pdf(tmp_path), 2, llm, SETTINGS, SavedMarkdown()
    )

    assert markdown == "<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n\n<!-- blank -->\n"


async def test_parse_pdf_to_markdown_sends_each_page_image_with_the_parser_settings(
    tmp_path: Path,
) -> None:
    path = _two_page_pdf(tmp_path)
    llm = FakeLLMProvider(["# Setup", "# Scoring"])
    # Not the defaults, so the call can only match if it uses the settings it's given.
    settings = Settings(
        parser_model="parser",
        parser_max_output_tokens=123,
        parser_reasoning_effort="none",
        parser_image_px=600,
    )

    await parse_pdf_to_markdown(path, 2, llm, settings, SavedMarkdown())

    assert [call.parts for call in llm.calls] == [
        [ImagePart(render_page(path, page, settings.parser_image_px))] for page in (1, 2)
    ]
    assert [(call.model, call.max_output_tokens, call.reasoning_effort) for call in llm.calls] == [
        (settings.parser_model, settings.parser_max_output_tokens, settings.parser_reasoning_effort)
    ] * 2
    # The same instructions on every call: only the page image changes.
    assert llm.calls[0].instructions == llm.calls[1].instructions != ""


async def test_parse_pdf_to_markdown_saves_the_markdown_after_each_page(tmp_path: Path) -> None:
    llm = FakeLLMProvider(["# Setup", "# Scoring"])
    saved = SavedMarkdown()

    await parse_pdf_to_markdown(_two_page_pdf(tmp_path), 2, llm, SETTINGS, saved)

    assert saved.copies == [FIRST_PAGE, BOTH_PAGES]
    assert saved.errors == [{}, {}]


@pytest.mark.parametrize(
    ("page_1", "page_count", "errors"),
    [
        (CUT_OFF, 2, {1: CUT_OFF_REASON}),
        (
            RequestRefusedError("Invalid image"),
            2,
            {1: "the model's API refused the page: Invalid image"},
        ),
        # The PDF has 2 pages, so page 3 can't be drawn and is never sent to the model.
        ("# Setup", 3, {3: "the page couldn't be drawn from the PDF: "}),
    ],
    ids=["reply cut off", "request refused", "page not drawn"],
)
async def test_parse_pdf_to_markdown_leaves_a_page_it_cannot_read_empty_with_its_reason(
    tmp_path: Path, page_1: Completion | str | Exception, page_count: int, errors: dict[int, str]
) -> None:
    replies = [page_1, "# Scoring"] if page_count == 2 else ["# Setup", "# Scoring"]
    llm = FakeLLMProvider(replies)
    saved = SavedMarkdown()

    await parse_pdf_to_markdown(_two_page_pdf(tmp_path), page_count, llm, SETTINGS, saved)

    assert len(llm.calls) == 2
    [(page, reason)] = errors.items()
    assert saved.errors[-1].keys() == {page}
    assert saved.errors[-1][page].startswith(reason)


async def test_parse_pdf_to_markdown_goes_on_past_a_page_it_cannot_read(tmp_path: Path) -> None:
    llm = FakeLLMProvider([CUT_OFF, "# Scoring"])
    saved = SavedMarkdown()

    markdown = await parse_pdf_to_markdown(_two_page_pdf(tmp_path), 2, llm, SETTINGS, saved)

    assert markdown == SECOND_PAGE  # page 1 left empty: still to read
    assert saved.copies == [EMPTY_PAGES, SECOND_PAGE]
    assert saved.errors == [{1: CUT_OFF_REASON}, {1: CUT_OFF_REASON}]


async def test_parse_pdf_to_markdown_stops_after_too_many_pages_in_a_row_it_cannot_read(
    tmp_path: Path,
) -> None:
    settings = Settings(parse_max_failures_in_a_row=2)
    llm = FakeLLMProvider([CUT_OFF, CUT_OFF, "# Scoring"])
    saved = SavedMarkdown()

    with pytest.raises(
        TooManyPageErrorsError, match=r"2 pages in a row couldn't be read.*\(page 2: the reply"
    ):
        await parse_pdf_to_markdown(_three_page_pdf(tmp_path), 3, llm, settings, saved)

    assert len(llm.calls) == 2  # page 3 is never sent, so never paid for
    assert saved.errors[-1] == {1: CUT_OFF_REASON, 2: CUT_OFF_REASON}


async def test_parse_pdf_to_markdown_counts_only_pages_in_a_row_it_cannot_read(
    tmp_path: Path,
) -> None:
    settings = Settings(parse_max_failures_in_a_row=2)
    llm = FakeLLMProvider([CUT_OFF, "# Scoring", CUT_OFF])

    markdown = await parse_pdf_to_markdown(
        _three_page_pdf(tmp_path), 3, llm, settings, SavedMarkdown()
    )

    assert len(llm.calls) == 3
    assert unread_pages(markdown) == [1, 3]


async def test_parse_pdf_to_markdown_reads_the_pages_never_tried_past_ones_that_fail_again(
    tmp_path: Path,
) -> None:
    # Retry after a run that failed on pages 1 and 2, then stopped before page 3.
    settings = Settings(parse_max_failures_in_a_row=2)
    llm = FakeLLMProvider([CUT_OFF, CUT_OFF, "# Scoring"])

    markdown = await parse_pdf_to_markdown(
        _three_page_pdf(tmp_path),
        3,
        llm,
        settings,
        SavedMarkdown(),
        stored=EMPTY_THREE_PAGES,
        page_errors={1: CUT_OFF_REASON, 2: CUT_OFF_REASON},
    )

    assert len(llm.calls) == 3
    assert unread_pages(markdown) == [1, 2]


async def test_parse_pdf_to_markdown_counts_new_page_errors_in_a_row_across_one_that_failed_before(
    tmp_path: Path,
) -> None:
    settings = Settings(parse_max_failures_in_a_row=2)
    llm = FakeLLMProvider([CUT_OFF, CUT_OFF, CUT_OFF])

    with pytest.raises(TooManyPageErrorsError, match=r"\(page 3: "):
        await parse_pdf_to_markdown(
            _three_page_pdf(tmp_path),
            3,
            llm,
            settings,
            SavedMarkdown(),
            stored=EMPTY_THREE_PAGES,
            page_errors={2: CUT_OFF_REASON},
        )


async def test_parse_pdf_to_markdown_stops_at_any_other_error_and_keeps_the_pages_saved(
    tmp_path: Path,
) -> None:
    llm = FakeLLMProvider(["# Setup", RuntimeError("the connection dropped")])
    saved = SavedMarkdown()

    with pytest.raises(RuntimeError, match="the connection dropped"):
        await parse_pdf_to_markdown(_three_page_pdf(tmp_path), 3, llm, SETTINGS, saved)

    assert len(llm.calls) == 2  # page 3 isn't tried
    assert saved.copies == ["<!-- page 1 -->\n\n# Setup\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n"]


@pytest.mark.parametrize(
    ("stored", "page", "markdown"),
    [(FIRST_PAGE, 2, BOTH_PAGES), (SECOND_PAGE, 1, BOTH_PAGES)],
    ids=["page 2 unread", "page 1 unread"],
)
async def test_parse_pdf_to_markdown_reads_only_the_pages_left_unread(
    tmp_path: Path, stored: str, page: int, markdown: str
) -> None:
    path = _two_page_pdf(tmp_path)
    llm = FakeLLMProvider(["# Setup" if page == 1 else "# Scoring"])
    saved = SavedMarkdown()

    result = await parse_pdf_to_markdown(path, 2, llm, SETTINGS, saved, stored=stored)

    assert result == markdown
    assert saved.copies == [markdown]
    assert [call.parts for call in llm.calls] == [
        [ImagePart(render_page(path, page, SETTINGS.parser_image_px))]
    ]


async def test_parse_pdf_to_markdown_replaces_a_page_reason_only_when_it_reads_the_page(
    tmp_path: Path,
) -> None:
    errors = {1: "an old reason", 2: "another old reason"}
    llm = FakeLLMProvider(["# Setup", CUT_OFF])
    saved = SavedMarkdown()

    await parse_pdf_to_markdown(
        _three_page_pdf(tmp_path),
        3,
        llm,
        SETTINGS,
        saved,
        stored=THREE_PAGES_2_READ,
        page_errors=errors,
    )

    assert saved.errors == [{2: "another old reason"}, {2: "another old reason", 3: CUT_OFF_REASON}]
    assert errors == {1: "an old reason", 2: "another old reason"}  # the caller's dict is kept


@pytest.mark.parametrize(
    ("stored", "messages"),
    [
        (
            None,
            [
                "parsed page 1 of 2: 0 input and 0 output tokens so far",
                "parsed page 2 of 2: 0 input and 0 output tokens so far",
            ],
        ),
        (
            FIRST_PAGE,
            [
                "reading the 1 of 2 pages not read yet",
                "parsed page 2 of 2: 0 input and 0 output tokens so far",
            ],
        ),
    ],
    ids=["nothing stored", "page 1 stored"],
)
async def test_parse_pdf_to_markdown_logs_each_page_and_how_many_are_left(
    tmp_path: Path, caplog: pytest.LogCaptureFixture, stored: str | None, messages: list[str]
) -> None:
    caplog.set_level(logging.INFO, logger="app.ingestion.llm_parser")

    await parse_pdf_to_markdown(
        _two_page_pdf(tmp_path),
        2,
        FakeLLMProvider(["# Setup", "# Scoring"]),
        SETTINGS,
        SavedMarkdown(),
        stored=stored,
    )

    assert [record.getMessage() for record in caplog.records] == messages


async def test_parse_pdf_to_markdown_logs_a_page_it_cannot_read(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.WARNING, logger="app.ingestion.llm_parser")

    await parse_pdf_to_markdown(
        _two_page_pdf(tmp_path),
        2,
        FakeLLMProvider([CUT_OFF, "# Scoring"]),
        SETTINGS,
        SavedMarkdown(),
    )

    assert [record.getMessage() for record in caplog.records] == [
        f"page 1 of 2 couldn't be read: {CUT_OFF_REASON}"
    ]


async def test_parse_pdf_to_markdown_returns_a_stored_copy_with_every_page_read_as_it_is(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    llm = FakeLLMProvider([])
    saved = SavedMarkdown()
    caplog.set_level(logging.INFO, logger="app.ingestion.llm_parser")

    markdown = await parse_pdf_to_markdown(
        _two_page_pdf(tmp_path), 2, llm, SETTINGS, saved, stored=BOTH_PAGES
    )

    assert markdown == BOTH_PAGES
    assert (llm.calls, saved.copies) == ([], [])
    assert caplog.records == []  # nothing left to read, so no "reading" line


@pytest.mark.parametrize(
    "stored",
    [
        "<!-- page 2 -->\n\n# Scoring\n",
        "<!-- page 1 -->\n\n# Setup\n\n<!-- page 1 -->\n\n# Setup\n",
        "<!-- page 1 -->\n\n# Setup\n",
        "<!-- page 1 -->\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n",
    ],
    ids=["starting at page 2", "page 1 twice", "too few pages", "more pages than the PDF"],
)
async def test_parse_pdf_to_markdown_starts_again_without_a_line_for_each_page_stored(
    tmp_path: Path, stored: str
) -> None:
    llm = FakeLLMProvider(["# Setup", "# Scoring"])

    markdown = await parse_pdf_to_markdown(
        _two_page_pdf(tmp_path), 2, llm, SETTINGS, SavedMarkdown(), stored=stored
    )

    assert markdown == BOTH_PAGES
    assert len(llm.calls) == 2
