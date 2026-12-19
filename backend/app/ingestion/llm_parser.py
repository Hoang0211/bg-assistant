"""Parse a rulebook by sending each page's image to a vision model, which writes it as Markdown."""

import asyncio
import logging
import re
from collections.abc import Awaitable, Callable
from pathlib import Path

from app.config import Settings
from app.ingestion.markdown_elements import (
    BLANK_PAGE,
    empty_pages,
    has_every_page,
    unread_pages,
    with_page_text,
)
from app.ingestion.pdf_info import render_page
from app.llm.base import Completion, ImagePart, LLMProvider, RequestRefusedError

logger = logging.getLogger(__name__)

# Stores the rulebook's Markdown so far and, by page, why each page still unread failed.
SaveMarkdown = Callable[[str, dict[int, str]], Awaitable[None]]

# The contract for each page's Markdown, the same on every call. It's under OpenAI's 1,024-token
# minimum for prompt caching, so each page pays for it in full (about 450 tokens).
_INSTRUCTIONS = """\
You transcribe one page of a board game rulebook into Markdown. Follow these rules:

1. Copy the text verbatim: the same words, numbers and order. Never summarise, paraphrase,
correct or add text.
2. Use Markdown headings (#, ##, ###) only for real section titles, with levels that follow the
rulebook's structure, not just font size. Never turn part of a sentence into a heading.
3. Write captions, references such as "Illustration A" and the titles of boxes or callouts (such
as "Example" or "Important") as bold text, not as headings.
4. Write sidebars and boxed notes as blockquotes, in the section they belong to.
5. Read in the order a person would: each column top to bottom, columns left to right. Join a
sentence that a picture or a column break splits. The page may start or end in the middle of a
sentence: copy that part as it is, without completing it or leaving it out.
6. Write tables as Markdown tables.
7. Write out text inside pictures when it matters for play, such as a legend, a chart of odds, or
the components and how many there are (keep counts such as "x9"), as a list or table under a
bold label. Skip decorative text (logos, artwork lettering), card text that only illustrates a
rule, and labels that only name what a picture shows.
8. Leave out page numbers and running headers or footers.
9. Write an icon that stands for a game term (a resource, a card type, an action) as that term in
square brackets, such as [wood]. Leave out decorative icons and symbols.
10. Output only the Markdown, with no code fences and no comments."""


class PageError(Exception):
    """Raised when one page can't be read; the parse notes why and goes on to the next page."""


class TooManyPageErrorsError(Exception):
    """Raised when `parse_max_failures_in_a_row` pages in a row can't be read."""


# A code fence around a whole reply, which rule 10 forbids but a model sometimes writes anyway.
_FENCED = re.compile(r"```[\w-]*\n(.*?)\n?```", re.DOTALL)


def _without_fence(text: str) -> str:
    fenced = _FENCED.fullmatch(text)
    return fenced[1].strip() if fenced else text


async def _read_page(path: Path, page: int, llm: LLMProvider, settings: Settings) -> Completion:
    try:
        png = await asyncio.to_thread(render_page, path, page, settings.parser_image_px)
    except Exception as error:
        raise PageError(f"the page couldn't be drawn from the PDF: {error}") from error
    try:
        completion = await llm.complete(
            settings.parser_model,
            _INSTRUCTIONS,
            [ImagePart(png)],
            settings.parser_max_output_tokens,
            settings.parser_reasoning_effort,
        )
    except RequestRefusedError as error:
        raise PageError(f"the model's API refused the page: {error}") from error
    if not completion.complete:
        raise PageError(
            f"the reply was cut off at {settings.parser_max_output_tokens} output tokens"
        )
    return completion


async def parse_pdf_to_markdown(
    path: Path,
    page_count: int,
    llm: LLMProvider,
    settings: Settings,
    save: SaveMarkdown,
    stored: str | None = None,
    page_errors: dict[int, str] | None = None,
) -> str:
    """Write a PDF's pages as Markdown, one model call per page, each page under its
    `<!-- page N -->` line, and return it.

    Only the pages still empty in `stored` are read, in order: every page when there's no stored
    copy, or when it doesn't have a line for each page (then it isn't trusted). Each call gets
    only its page's image, so pages can be read in any order. The Markdown and the reasons in
    `page_errors` are saved after each page, so a failure keeps the pages already paid for.

    A page the model can't read (`PageError`) is left empty, with its reason, and the parse goes
    on; so the Markdown returned can still have empty pages. Any other error stops the parse,
    since every page would fail the same way, as do `parse_max_failures_in_a_row` page errors
    in a row. A page that already failed in an earlier run (it has a reason in `page_errors`)
    neither counts towards that nor breaks a run of them: it may well fail the same way again,
    and the pages never tried after it must still be read. A page the model finds blank gets
    `<!-- blank -->`, so it isn't read again.
    """
    if stored is not None and has_every_page(stored, page_count):
        markdown = stored
    else:
        markdown = empty_pages(page_count)
    errors = dict(page_errors or {})
    failed_before = set(errors)
    unread = unread_pages(markdown)
    if 0 < len(unread) < page_count:
        logger.info("reading the %d of %d pages not read yet", len(unread), page_count)

    input_tokens = output_tokens = in_a_row = 0
    for page in unread:
        try:
            completion = await _read_page(path, page, llm, settings)
        except PageError as error:
            errors[page] = str(error)
            await save(markdown, errors)
            logger.warning("page %d of %d couldn't be read: %s", page, page_count, error)
            if page in failed_before:
                continue
            in_a_row += 1
            if in_a_row == settings.parse_max_failures_in_a_row:
                raise TooManyPageErrorsError(
                    f"{in_a_row} pages in a row couldn't be read, so the parse stopped "
                    f"(page {page}: {error})"
                ) from error
            continue

        in_a_row = 0
        input_tokens += completion.usage.input_tokens
        output_tokens += completion.usage.output_tokens
        logger.info(
            "parsed page %d of %d: %d input and %d output tokens so far",
            page,
            page_count,
            input_tokens,
            output_tokens,
        )
        errors.pop(page, None)
        text = _without_fence(completion.text.strip())
        markdown = with_page_text(markdown, page, text or BLANK_PAGE)
        await save(markdown, errors)

    return markdown
