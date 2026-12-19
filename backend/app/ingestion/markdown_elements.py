"""Read the LLM parser's Markdown into the elements the chunker takes."""

import re

from app.ingestion.chunker import join_page_breaks
from app.ingestion.elements import PATH_SEPARATOR, Element, ElementKind

_PAGE_MARKER = re.compile(r"<!-- page (\d+) -->")
# Under a page's line, marks it as read and blank, so it isn't taken for a page still to read.
BLANK_PAGE = "<!-- blank -->"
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


def _is_blank_mark(line: str) -> bool:
    # Only a line that's just the mark, as for a page line, so the reader and the page states agree.
    return line.rstrip() == BLANK_PAGE


def without_blank_marks(text: str) -> str:
    """The text without its `<!-- blank -->` lines, which are a page's state, not its text."""
    return "".join(line for line in text.splitlines(keepends=True) if not _is_blank_mark(line))


def _blocks(markdown: str) -> list[str]:
    blocks: list[str] = []
    current: list[str] = []
    for raw_line in markdown.splitlines():
        # The blank mark holds no text: it separates blocks as an empty line does.
        line = "" if _is_blank_mark(raw_line) else raw_line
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
    """Whether the Markdown has a line for each of the rulebook's pages: page markers exactly 1 to
    `page_count`, in order. Pages can still be empty, that is unread (see `unread_pages`)."""
    return pages_from_start(markdown) == page_count


def empty_pages(page_count: int) -> str:
    """Markdown with each page's `<!-- page N -->` line and nothing under it: every page unread."""
    return "\n\n".join(f"<!-- page {page} -->" for page in range(1, page_count + 1)) + "\n"


def unread_pages(markdown: str) -> list[int]:
    """The pages with nothing under their line, in order: no text, and no `<!-- blank -->` line
    marking them read and blank. A parse reads these, and a rulebook with any isn't searched."""
    return [page for page, text in split_pages(markdown).items() if not text.strip()]


def is_whole(markdown: str | None, page_count: int) -> bool:
    """Whether the Markdown has a line for each page and every page read, so it can be searched."""
    return (
        markdown is not None and has_every_page(markdown, page_count) and not unread_pages(markdown)
    )


def with_page_text(markdown: str, page: int, text: str) -> str:
    """The Markdown with `text` under page `page`'s line, in place of what was there; the other
    pages are kept as they are. The Markdown must have that page's line."""
    lines = markdown.splitlines(keepends=True)
    start = [_page_number(line) for line in lines].index(page)
    end = start + 1
    while end < len(lines) and _page_number(lines[end]) is None:
        end += 1
    page_lines = [lines[start].rstrip("\r\n") + "\n", "\n", text.strip("\n") + "\n"]
    after = ["\n", *lines[end:]] if end < len(lines) else []
    return "".join([*lines[:start], *page_lines, *after])
