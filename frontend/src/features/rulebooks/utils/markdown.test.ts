import { describe, expect, it } from "vitest";
import { firstWrongPage, unreadPages } from "@/features/rulebooks/utils/markdown";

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
    ["a page with nothing under its line", "<!-- page 1 -->\n<!-- page 2 -->\n<!-- page 3 -->"],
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

describe("unreadPages", () => {
  it.each([
    ["every page with text", markdown(1, 2, 3), []],
    [
      "a page with nothing under its line",
      "<!-- page 1 -->\nA.\n<!-- page 2 -->\n<!-- page 3 -->\nC.",
      [2],
    ],
    [
      "a page with only spaces and empty lines",
      "<!-- page 1 -->\nA.\n<!-- page 2 -->\n  \n\t\n<!-- page 3 -->\nC.",
      [2],
    ],
    ["the last page empty", "<!-- page 1 -->\nA.\n<!-- page 2 -->\nB.\n<!-- page 3 -->\n", [3]],
    ["no page read", "<!-- page 1 -->\n\n<!-- page 2 -->\n\n<!-- page 3 -->\n", [1, 2, 3]],
    [
      "a page marked blank",
      "<!-- page 1 -->\nA.\n<!-- page 2 -->\n\n<!-- blank -->\n\n<!-- page 3 -->\nC.",
      [],
    ],
    [
      "a page with text and the blank mark",
      "<!-- page 1 -->\nA.\n<!-- page 2 -->\n<!-- blank -->\nB.\n<!-- page 3 -->\nC.",
      [],
    ],
    [
      "Windows line breaks",
      "<!-- page 1 -->\r\n\r\n<!-- page 2 -->\r\nB.\r\n<!-- page 3 -->\r\nC.",
      [1],
    ],
    [
      "a page line with trailing whitespace",
      "<!-- page 1 -->\nA.\n<!-- page 2 -->  \n<!-- page 3 -->\nC.",
      [2],
    ],
    [
      "text before the first page's line, which is no page's",
      "Intro.\n<!-- page 1 -->\n<!-- page 2 -->\nB.\n<!-- page 3 -->\nC.",
      [1],
    ],
  ])("finds %s", (_, text, pages) => {
    expect(unreadPages(text)).toEqual(pages);
  });
});
