import { describe, expect, it } from "vitest";
import { blankPages, firstWrongPage } from "@/features/rulebooks/utils/markdown";

/** Markdown with a line for each of `pages`, in that order, and some text under each. */
function markdown(...pages: number[]) {
  return pages.map((page) => `<!-- page ${page} -->\n\nThe rules on page ${page}.\n`).join("\n");
}

describe("firstWrongPage", () => {
  it.each([
    ["every page's line, in order", markdown(1, 2, 3)],
    [
      "trailing whitespace after a line",
      "<!-- page 1 -->  \t\ntext\n<!-- page 2 -->\n<!-- page 3 -->",
    ],
    ["Windows line breaks", "<!-- page 1 -->\r\ntext\r\n<!-- page 2 -->\r\n<!-- page 3 -->"],
    // Python's splitlines() splits at these too, so the backend reads the line as its own.
    ["a line break Python splits at", "<!-- page 1 -->\u2028<!-- page 2 -->\x1c<!-- page 3 -->"],
    [
      "a blank page, with nothing under its line",
      "<!-- page 1 -->\n<!-- page 2 -->\n<!-- page 3 -->",
    ],
  ])("passes %s", (_, text) => {
    expect(firstWrongPage(text, 3)).toBeNull();
  });

  it.each([
    ["a deleted line", markdown(1, 3), 2],
    ["two lines swapped", markdown(1, 3, 2), 2],
    ["the last line deleted", markdown(1, 2), 3],
    ["a line for a page past the last", markdown(1, 2, 3, 4), 4],
    ["a line repeated", markdown(1, 2, 2, 3), 3],
    ["no lines at all", "The rules.", 1],
    ["text typed on a line", "<!-- page 1 -->\n<!-- page 2 --> Setup\n<!-- page 3 -->", 2],
    ["text typed before a line", "<!-- page 1 -->\nSetup <!-- page 2 -->\n<!-- page 3 -->", 2],
    ["a space before a line", "<!-- page 1 -->\n <!-- page 2 -->\n<!-- page 3 -->", 2],
    ["a line changed", "<!-- page 1 -->\n<!-- page two -->\n<!-- page 3 -->", 2],
  ])("finds %s", (_, text, page) => {
    expect(firstWrongPage(text, 3)).toBe(page);
  });
});

describe("blankPages", () => {
  it.each([
    ["no page without text", markdown(1, 2, 3), []],
    ["a page with nothing under its line", "<!-- page 1 -->\n\nSetup\n\n<!-- page 2 -->\n", [2]],
    [
      "the pages a parse never reached",
      "<!-- page 1 -->\n\nSetup\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n\n<!-- page 4 -->\n",
      [2, 3, 4],
    ],
    ["a page with only whitespace", "<!-- page 1 -->\n \t\r\n<!-- page 2 -->\nSetup", [1]],
    ["a page with text on its last line", "<!-- page 1 -->\n<!-- page 2 -->\nSetup", [1]],
  ])("finds %s", (_, text, pages) => {
    expect(blankPages(text)).toEqual(pages);
  });
});
