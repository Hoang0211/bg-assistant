import type { Citation, HistoryMessage } from "@/api/types";

// The agent's citation: "[Catan p. 12]" or "[Seafarers pp. 6–7]", a game's name and a page or a
// range. The prompt asks for one to a bracket, but the model sometimes lists several
// ("[Power Grid pp. 4, 7]", "pp. 4 and 6–7"), so a list is read too.
const PAGES = String.raw`\d+(?:[–-]\d+)?`;
const SEPARATOR = String.raw`(?:,\s*(?:and\s+)?|\s+and\s+)`;
const CITATION = new RegExp(
  String.raw`\[([^[\]]+?) pp?\. (${PAGES}(?:${SEPARATOR}${PAGES})*)\]`,
  "g",
);

/** Where a citation opens: its rulebook's page in the PDF viewer, at the cited page. */
export function citationHref(citation: Citation, page: number): string {
  return `/rulebooks/${citation.rulebook_id}?page=${page}`;
}

/** One page or range of a citation, "12" or "6–7", linked to the excerpt holding its first page. */
function linkPages(gameName: string, pages: string, citations: Citation[]): string {
  const [firstPage, lastPage] = pages.split(/[–-]/);
  const label =
    lastPage === undefined || lastPage === firstPage
      ? `${gameName} p. ${firstPage}`
      : `${gameName} pp. ${pages}`;
  const page = Number(firstPage);
  const excerpt = citations.find(
    (citation) =>
      citation.game_name === gameName && citation.page_start <= page && page <= citation.page_end,
  );
  // The brackets are escaped so they show inside the link's text.
  return excerpt ? `[\\[${label}\\]](${citationHref(excerpt, page)})` : `[${label}]`;
}

/**
 * The answer's Markdown with each "[Catan p. 12]" made a link to the excerpt it cites: the first
 * from that game whose pages hold the cited page (a range's first). A citation no excerpt holds,
 * such as a page the model got wrong, stays text. A range of one page, "pp. 6–6", reads "p. 6".
 * A list, "[Catan pp. 4, 7]", becomes a citation for each of its pages or ranges, "[Catan p. 4]
 * [Catan p. 7]", each linked on its own.
 */
export function linkCitations(text: string, citations: Citation[]): string {
  return text.replace(CITATION, (_, gameName: string, pageList: string) =>
    pageList
      .split(new RegExp(SEPARATOR))
      .map((pages) => linkPages(gameName, pages, citations))
      .join(" "),
  );
}

/**
 * The excerpts each message's citations may open: its own first, then those of the messages before
 * it, the latest first. An answer can cite a page an earlier search found, since the model reads
 * the whole conversation, while only an answer right after a search has excerpts of its own.
 */
export function citableExcerpts(messages: HistoryMessage[]): Citation[][] {
  const citable: Citation[][] = [];
  let collected: Citation[] = [];
  for (const message of messages) {
    collected = [...message.citations, ...collected];
    citable.push(collected);
  }
  return citable;
}
