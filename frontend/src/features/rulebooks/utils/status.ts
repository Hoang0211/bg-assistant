import type { RulebookRead } from "@/api/types";

/** Whether a rulebook is waiting to be ingested or being ingested, so its status will change. */
export function isIngesting(rulebook: RulebookRead): boolean {
  return rulebook.status === "uploaded" || rulebook.status === "processing";
}

/**
 * The warning for a ready rulebook's pages where no text was kept, e.g. "No text was kept on pages
 * 3 and 8.", or null when every page kept some.
 */
export function emptyPagesWarning(rulebook: RulebookRead): string | null {
  const pages = rulebook.parse_report?.empty_pages ?? [];
  if (pages.length === 0) {
    return null;
  }
  if (pages.length === 1) {
    return `No text was kept on page ${pages[0]}.`;
  }
  return `No text was kept on pages ${pages.slice(0, -1).join(", ")} and ${pages.at(-1)}.`;
}
