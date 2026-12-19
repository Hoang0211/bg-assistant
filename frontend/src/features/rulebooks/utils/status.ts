import type { RulebookRead } from "@/api/types";
import { pageCountText, pagesText } from "@/features/rulebooks/utils/pages";

/** Whether a rulebook is waiting to be ingested or being ingested, so its status will change. */
export function isIngesting(rulebook: RulebookRead): boolean {
  return rulebook.status === "uploaded" || rulebook.status === "processing";
}

/** How often a list of rulebooks is asked for again while any is waiting or being ingested. */
export const INGEST_POLL_MS = 3_000;

/**
 * A rulebook list's `refetchInterval`: every few seconds while any of its rulebooks is being
 * ingested, so each status changes on its own, and never once none is.
 */
export function pollWhileIngesting(query: { state: { data?: RulebookRead[] } }): number | false {
  return query.state.data?.some(isIngesting) ? INGEST_POLL_MS : false;
}

/**
 * The warning for a ready rulebook's pages where no text was kept, e.g. "No text was kept on pages
 * 3 and 8.", or null when every page kept some.
 */
export function emptyPagesWarning(rulebook: RulebookRead): string | null {
  const pages = rulebook.parse_report?.empty_pages ?? [];
  return pages.length === 0 ? null : `No text was kept on ${pagesText(pages)}.`;
}

/**
 * The warning for an incomplete rulebook, e.g. "3 of 8 pages aren't read yet, so it can't be
 * searched.", or null for any other.
 */
export function unreadPagesWarning(rulebook: RulebookRead): string | null {
  if (rulebook.status !== "incomplete") {
    return null;
  }
  const count = rulebook.unread_page_count;
  const verb = count === 1 ? "isn't" : "aren't";
  return `${count} of ${pageCountText(rulebook.page_count)} ${verb} read yet, so it can't be searched.`;
}
