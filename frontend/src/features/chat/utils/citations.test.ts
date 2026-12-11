import { describe, expect, it } from "vitest";
import type { Citation, HistoryMessage } from "@/api/types";
import { citableExcerpts, linkCitations } from "@/features/chat/utils/citations";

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
      "links a range of one page as that page",
      "See [Catan pp. 8–8].",
      [catan],
      "See [\\[Catan p. 8\\]](/rulebooks/1?page=8).",
    ],
    [
      "links to the first excerpt that holds the page",
      "See [Catan p. 9].",
      [catan, excerpt("Catan", 3, 9, 9)],
      "See [\\[Catan p. 9\\]](/rulebooks/1?page=9).",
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
    [
      "leaves a range of one page no excerpt holds as text, as that page",
      "See [Azul pp. 8-8].",
      [catan],
      "See [Azul p. 8].",
    ],
    [
      "splits a list of pages into a citation for each, linked on its own",
      "See [Catan pp. 8, 10].",
      [catan],
      "See [\\[Catan p. 8\\]](/rulebooks/1?page=8) [\\[Catan p. 10\\]](/rulebooks/1?page=10).",
    ],
    [
      "splits a list of a page and a range",
      "See [Catan pp. 8, 9–10].",
      [catan],
      "See [\\[Catan p. 8\\]](/rulebooks/1?page=8) [\\[Catan pp. 9–10\\]](/rulebooks/1?page=9).",
    ],
    [
      "splits a list joined by and",
      "See [Catan pp. 8 and 10].",
      [catan],
      "See [\\[Catan p. 8\\]](/rulebooks/1?page=8) [\\[Catan p. 10\\]](/rulebooks/1?page=10).",
    ],
    [
      "splits a list ending in a comma and and",
      "See [Catan pp. 8, 9, and 10].",
      [catan],
      "See [\\[Catan p. 8\\]](/rulebooks/1?page=8) [\\[Catan p. 9\\]](/rulebooks/1?page=9) [\\[Catan p. 10\\]](/rulebooks/1?page=10).",
    ],
    [
      "splits a list with no space after its comma",
      "See [Catan pp. 8,10].",
      [catan],
      "See [\\[Catan p. 8\\]](/rulebooks/1?page=8) [\\[Catan p. 10\\]](/rulebooks/1?page=10).",
    ],
    [
      "reads a range of one page in a list as that page",
      "See [Catan pp. 8, 9–9].",
      [catan],
      "See [\\[Catan p. 8\\]](/rulebooks/1?page=8) [\\[Catan p. 9\\]](/rulebooks/1?page=9).",
    ],
    [
      "leaves a listed page no excerpt holds as text, linking the others",
      "See [Catan pp. 8, 12].",
      [catan],
      "See [\\[Catan p. 8\\]](/rulebooks/1?page=8) [Catan p. 12].",
    ],
    ["leaves other brackets alone", "Pick [one] of them.", [catan], "Pick [one] of them."],
    [
      "leaves a bracket with words after its pages alone",
      "See [Catan pp. 8 for setup].",
      [catan],
      "See [Catan pp. 8 for setup].",
    ],
  ])("%s", (_, text, citations, expected) => {
    expect(linkCitations(text, citations)).toBe(expected);
  });
});

describe("citableExcerpts", () => {
  function message(role: HistoryMessage["role"], citations: Citation[] = []): HistoryMessage {
    return { role, text: "", citations, web_sources: [] };
  }

  it("gives each message its own excerpts, then those of the messages before it, the latest first", () => {
    const later = excerpt("Catan", 1, 12, 12);

    expect(
      citableExcerpts([
        message("user"),
        message("assistant", [catan]),
        message("user"),
        message("assistant", [later, seafarers]),
        message("user"),
        message("assistant"),
      ]),
    ).toEqual([
      [],
      [catan],
      [catan],
      [later, seafarers, catan],
      [later, seafarers, catan],
      [later, seafarers, catan],
    ]);
  });
});
