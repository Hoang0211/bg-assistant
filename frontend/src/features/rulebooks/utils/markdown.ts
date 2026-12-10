// The line breaks Python's `str.splitlines()` splits at, as the backend reads the Markdown. A
// "\r\n" splits in two here, which only adds an empty line.
const LINE_BREAK = /[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;

/** The pages a rulebook's Markdown starts, in order: from each line that's only its marker. */
function pageLines(markdown: string): number[] {
  return markdown
    .split(LINE_BREAK)
    .map((line) => /^<!-- page (\d+) -->$/.exec(line.trimEnd()))
    .filter((match) => match !== null)
    .map((match) => Number(match[1]));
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
