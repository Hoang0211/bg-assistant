import type { Citation, HistoryMessage } from "@/api/types";

// The agent's citation: "[Catan p. 12]" or "[Seafarers pp. 6–7]", a game's name and a page or a
// range, one to a bracket.
const CITATION = /\[([^[\]]+?) pp?\. (\d+)(?:[–-](\d+))?\]/g;

/** Where a citation opens: its rulebook's page in the PDF viewer, at the cited page. */
export function citationHref(citation: Citation, page: number): string {
  return `/rulebooks/${citation.rulebook_id}?page=${page}`;
}

/**
 * The answer's Markdown with each "[Catan p. 12]" made a link to the excerpt it cites: the first
 * from that game whose pages hold the cited page (a range's first). A citation no excerpt holds,
 * such as a page the model got wrong, stays text. A range of one page, "pp. 6–6", reads "p. 6".
 */
export function linkCitations(text: string, citations: Citation[]): string {
  return text.replace(
    CITATION,
    (cited, gameName: string, firstPage: string, lastPage: string | undefined) => {
      const label = lastPage === firstPage ? `${gameName} p. ${firstPage}` : cited.slice(1, -1);
      const page = Number(firstPage);
      const excerpt = citations.find(
        (citation) =>
          citation.game_name === gameName &&
          citation.page_start <= page &&
          page <= citation.page_end,
      );
      // The brackets are escaped so they show inside the link's text.
      return excerpt ? `[\\[${label}\\]](${citationHref(excerpt, page)})` : `[${label}]`;
    },
  );
}

/**
 * The excerpts each message's citations may open: its own first, then those of the messages before
 * it, the latest first. An answer can cite a page an earlier search found, since the model reads
 * the whole conversation, while only an answer right after a search has excerpts of its own.
 */
export function citableExcerpts(messages: HistoryMessage[]): Citation[][] {
  const citable: Citation[][] = [];
  let sofar: Citation[] = [];
  for (const message of messages) {
    sofar = [...message.citations, ...sofar];
    citable.push(sofar);
  }
  return citable;
}
