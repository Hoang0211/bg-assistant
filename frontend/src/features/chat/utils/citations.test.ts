import { describe, expect, it } from "vitest";
import type { Citation } from "@/api/types";
import { linkCitations } from "@/features/chat/utils/citations";

function excerpt(
  gameName: string,
  rulebookId: number,
  pageStart: number,
  pageEnd: number,
): Citation {
  return {
    chunk_id: rulebookId * 100 + pageStart,
    rulebook_id: rulebookId,
    game_name: gameName,
    section_path: "Setup",
    page_start: pageStart,
    page_end: pageEnd,
  };
}

const catan = excerpt("Catan", 1, 8, 10);
const seafarers = excerpt("Catan: Seafarers", 2, 8, 8);

describe("linkCitations", () => {
  it.each<[string, string, Citation[], string]>([
    [
      "links a page an excerpt holds, at that page",
      "Discard half [Catan p. 9].",
      [catan],
      "Discard half [\\[Catan p. 9\\]](/rulebooks/1?page=9).",
    ],
    [
      "links a range at its first page, with an en dash",
      "See [Catan pp. 8–9].",
      [catan],
      "See [\\[Catan pp. 8–9\\]](/rulebooks/1?page=8).",
    ],
    [
      "links a range at its first page, with a hyphen",
      "See [Catan pp. 8-9].",
      [catan],
      "See [\\[Catan pp. 8-9\\]](/rulebooks/1?page=8).",
    ],
    [
      "links to the named game's excerpt when two hold the page",
      "Ships [Catan: Seafarers p. 8].",
      [catan, seafarers],
      "Ships [\\[Catan: Seafarers p. 8\\]](/rulebooks/2?page=8).",
    ],
    [
      "links every citation",
      "[Catan p. 8] and [Catan: Seafarers p. 8]",
      [catan, seafarers],
      "[\\[Catan p. 8\\]](/rulebooks/1?page=8) and [\\[Catan: Seafarers p. 8\\]](/rulebooks/2?page=8)",
    ],
    [
      "leaves a page after an excerpt's as text",
      "See [Catan p. 12].",
      [catan],
      "See [Catan p. 12].",
    ],
    [
      "leaves a page before an excerpt's as text",
      "See [Catan p. 7].",
      [catan],
      "See [Catan p. 7].",
    ],
    ["leaves a game no excerpt is from as text", "See [Azul p. 8].", [catan], "See [Azul p. 8]."],
    ["leaves other brackets alone", "Pick [one] of them.", [catan], "Pick [one] of them."],
  ])("%s", (_, text, citations, expected) => {
    expect(linkCitations(text, citations)).toBe(expected);
  });
});
