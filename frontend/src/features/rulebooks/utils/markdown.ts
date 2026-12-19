// The line breaks Python's `str.splitlines()` splits at, as the backend reads the Markdown. A
// "\r\n" splits in two here, which only adds an empty line.
const LINE_BREAK = /[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;

/** The page a line starts: only a line that's just its marker, trailing whitespace aside. */
function pageNumber(line: string): number | null {
  const marker = /^<!-- page (\d+) -->$/.exec(line.trimEnd());
  return marker ? Number(marker[1]) : null;
}

/** The pages a rulebook's Markdown starts, in order: from each line that's only its marker. */
function pageLines(markdown: string): number[] {
  return markdown
    .split(LINE_BREAK)
    .map(pageNumber)
    .filter((page) => page !== null);
}

/**
 * The backend's check on edited Markdown: each page's `<!-- page N -->` line is there, alone on
 * its line but for trailing whitespace, 1 to `pageCount` in order. Returns null when it passes,
 * or else the first page whose line isn't where it should be: missing, out of order, or past the
 * last page.
 */
export function firstWrongPage(markdown: string, pageCount: number): number | null {
  const pages = pageLines(markdown);
  for (let page = 1; page <= Math.max(pages.length, pageCount); page++) {
    if (page > pageCount || pages[page - 1] !== page) {
      return page;
    }
  }
  return null;
}

/**
 * The pages with nothing under their line, in order, as the backend finds them: no text, and no
 * `<!-- blank -->` line marking them read and blank. A rulebook with any isn't searched, and
 * Retry has the model read them.
 */
export function unreadPages(markdown: string): number[] {
  const pages = new Map<number, string>();
  let page: number | null = null;
  for (const line of markdown.split(LINE_BREAK)) {
    const number = pageNumber(line);
    if (number !== null) {
      page = number;
      pages.set(page, "");
    } else if (page !== null) {
      pages.set(page, pages.get(page) + line);
    }
  }
  return [...pages].filter(([, text]) => text.trim() === "").map(([number]) => number);
}
