import type { Citation } from "@/api/types";

// The agent's citation: "[Catan p. 12]" or "[Seafarers pp. 6–7]", a game's name and a page or a
// range, one to a bracket.
const CITATION = /\[([^[\]]+?) pp?\. (\d+)(?:[–-]\d+)?\]/g;

/** Where a citation opens: its rulebook's page in the PDF viewer, at the cited page. */
export function citationHref(citation: Citation, page: number): string {
  return `/rulebooks/${citation.rulebook_id}?page=${page}`;
}

/**
 * The answer's Markdown with each "[Catan p. 12]" made a link to the excerpt it cites: the one from
 * that game whose pages hold the cited page (a range's first). A citation no excerpt holds, such
 * as a page the model got wrong, stays text.
 */
export function linkCitations(text: string, citations: Citation[]): string {
  return text.replace(CITATION, (cited, gameName: string, firstPage: string) => {
    const page = Number(firstPage);
    const excerpt = citations.find(
      (citation) =>
        citation.game_name === gameName && citation.page_start <= page && page <= citation.page_end,
    );
    // The brackets are escaped so they show inside the link's text.
    return excerpt ? `[\\${cited.slice(0, -1)}\\]](${citationHref(excerpt, page)})` : cited;
  });
}
