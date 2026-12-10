"""Read the LLM parser's Markdown into the elements the chunker takes."""

import re

from app.ingestion.chunker import join_page_breaks
from app.ingestion.elements import PATH_SEPARATOR, Element, ElementKind

_PAGE_MARKER = re.compile(r"<!-- page (\d+) -->")
_HEADING = re.compile(r"(#{1,6}) +(.+)")
_LIST_ITEM = re.compile(r"(?:[-*+]|\d+[.)]) ")
# A line that's all bold: the parser writes captions and box titles this way.
_CAPTION = re.compile(r"\*\*[^*]+\*\*")


def _page_number(line: str) -> int | None:
    """The page a line starts: only a line that's just its marker, trailing whitespace aside.

    The reader, the page count and the page split all decide with this, on lines from
    `splitlines()`, so an edit that passes the page check is read with the same pages.
    """
    marker = _PAGE_MARKER.fullmatch(line.rstrip())
    return int(marker[1]) if marker else None


def _blocks(markdown: str) -> list[str]:
    blocks: list[str] = []
    current: list[str] = []
    for line in markdown.splitlines():
        if line.strip() and not _HEADING.fullmatch(line) and _page_number(line) is None:
            # Table rows and other lines never share a block, even with no blank line between
            # them, so a caption written right above a table stays a block of its own.
            if current and current[-1].startswith("|") != line.startswith("|"):
                blocks.append("\n".join(current))
                current = []
            current.append(line.rstrip())
            continue

        if current:
            blocks.append("\n".join(current))
            current = []
        if line.strip():
            blocks.append(line)
    if current:
        blocks.append("\n".join(current))
    return blocks


def _list_items(block: str) -> list[str]:
    items: list[str] = []
    for line in block.split("\n"):
        if _LIST_ITEM.match(line) or not items:
            items.append(line)
        else:
            items[-1] += f"\n{line}"  # a nested item or a continued line stays with its item
    return items


def _read_blocks(markdown: str) -> list[Element]:
    elements: list[Element] = []
    path: list[tuple[int, str]] = []  # the open headings, with their levels
    page = 1
    for block in _blocks(markdown):
        if (number := _page_number(block)) is not None:
            page = number
        elif heading := _HEADING.fullmatch(block):
            level = len(heading[1])
            path = [*(parent for parent in path if parent[0] < level), (level, heading[2].strip())]
            text = PATH_SEPARATOR.join(title for _, title in path)
            elements.append(Element(ElementKind.HEADING, text, page))
        elif all(line.startswith("|") for line in block.split("\n")):
            elements.append(Element(ElementKind.TABLE, block, page))
        elif _LIST_ITEM.match(block):
            elements.extend(
                Element(ElementKind.LIST_ITEM, item, page) for item in _list_items(block)
            )
        elif _CAPTION.fullmatch(block):
            elements.append(Element(ElementKind.CAPTION, block, page))
        else:
            elements.append(Element(ElementKind.PARAGRAPH, block, page))
    return elements


def _continue_sections(elements: list[Element]) -> list[Element]:
    continued: list[Element] = []
    path = ""
    for element in elements:
        if element.kind == ElementKind.HEADING:
            path = element.text
        elif path and continued and element.page > continued[-1].page:
            continued.append(Element(ElementKind.HEADING, path, element.page))
        continued.append(element)
    return continued


def markdown_to_elements(markdown: str) -> list[Element]:
    """Read Markdown with `<!-- page N -->` lines into elements, in order.

    A heading's text is its section path, built from the heading levels, and a line that's all
    bold is a caption. A page that doesn't start with a heading continues the previous page's
    section, under a repeat of its path, so no chunk spans a page break; only a sentence cut by
    the break is joined across it.
    """
    return _continue_sections(join_page_breaks(_read_blocks(markdown)))


def split_pages(markdown: str) -> dict[int, str]:
    """Each page's Markdown by page number, cut at the `<!-- page N -->` lines; any text before
    the first one is dropped."""
    pages: dict[int, str] = {}
    page: int | None = None
    for line in markdown.splitlines(keepends=True):
        if (number := _page_number(line)) is not None:
            page = number
            pages[page] = ""
        elif page is not None:
            pages[page] += line
    return pages


def pages_from_start(markdown: str) -> int:
    """How many pages the Markdown has from page 1 on: N when its page markers are 1 to N in
    order, and 0 for any other markers, since then no page can be trusted to be where it says."""
    numbers = [
        number for line in markdown.splitlines() if (number := _page_number(line)) is not None
    ]
    return len(numbers) if numbers == list(range(1, len(numbers) + 1)) else 0


def has_every_page(markdown: str, page_count: int) -> bool:
    """Whether the Markdown is a whole rulebook: page markers exactly 1 to `page_count`, in order.

    A parse stopped partway leaves a copy without its last pages, to resume from or finish by hand.
    """
    return pages_from_start(markdown) == page_count


def with_page(markdown: str, page: int, text: str) -> str:
    """The Markdown with one more page after it: its `<!-- page N -->` line, then its text."""
    page_markdown = f"<!-- page {page} -->\n\n{text}" if text else f"<!-- page {page} -->"
    return f"{markdown.rstrip()}\n\n{page_markdown}\n" if markdown else f"{page_markdown}\n"


def resume_point(stored: str | None, page_count: int) -> tuple[str, int]:
    """The part of a stored copy a parse goes on from, and how many pages it has.

    A copy whose page markers aren't 1, 2, ... in order, or that has more pages than the PDF,
    isn't trusted: nothing of it is kept, and the parse starts again from page 1.
    """
    done = pages_from_start(stored) if stored else 0
    if not stored or not 0 < done <= page_count:
        return "", 0
    return stored, done


def with_every_page(stored: str | None, page_count: int) -> str:
    """A parse's copy with an empty `<!-- page N -->` line for each page it didn't reach, after
    the pages it would resume from, so the rest can be typed in."""
    markdown, done = resume_point(stored, page_count)
    for page in range(done + 1, page_count + 1):
        markdown = with_page(markdown, page, "")
    return markdown


def without_unread_end(markdown: str, first_unread: int) -> str:
    """The Markdown cut before its empty pages at the end, from `first_unread` on: the pages no
    parse has read are kept for one to read, unless text was typed under them. Pages before
    `first_unread` were read, so they stay even when empty."""
    pages = split_pages(markdown)
    typed = [page for page, text in pages.items() if page >= first_unread and text.strip()]
    last = max([first_unread - 1, *typed])
    if last + 1 not in pages:
        return markdown
    kept: list[str] = []
    for line in markdown.splitlines(keepends=True):
        if _page_number(line) == last + 1:
            break
        kept.append(line)
    return f"{''.join(kept).rstrip()}\n" if last else ""
