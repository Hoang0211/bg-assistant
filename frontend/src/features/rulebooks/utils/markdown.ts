// The line breaks Python's `str.splitlines()` splits at, as the backend reads the Markdown. A
// "\r\n" splits in two here, which only adds an empty line.
const LINE_BREAK = /[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;

/** The page a line starts, if it's only a `<!-- page N -->` marker but for trailing whitespace. */
function pageOf(line: string): number | null {
  const match = /^<!-- page (\d+) -->$/.exec(line.trimEnd());
  return match && Number(match[1]);
}

/** The pages a rulebook's Markdown starts, in order: from each line that's only its marker. */
function pageLines(markdown: string): number[] {
  return markdown
    .split(LINE_BREAK)
    .map(pageOf)
    .filter((page) => page !== null);
}

/** The pages of stored Markdown with nothing but whitespace under their line, in order. */
export function blankPages(markdown: string): number[] {
  const textByPage = new Map<number, string>();
  let page: number | null = null;
  for (const line of markdown.split(LINE_BREAK)) {
    const start = pageOf(line);
    if (start !== null) {
      page = start;
      textByPage.set(page, "");
    } else if (page !== null) {
      textByPage.set(page, textByPage.get(page) + line.trim());
    }
  }
  return [...textByPage].filter(([, text]) => !text).map(([blank]) => blank);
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
