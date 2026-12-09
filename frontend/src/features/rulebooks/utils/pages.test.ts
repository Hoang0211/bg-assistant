import { describe, expect, it } from "vitest";
import { pageCountText, pagesText } from "@/features/rulebooks/utils/pages";

describe("pageCountText", () => {
  it.each([
    [1, "1 page"],
    [2, "2 pages"],
    [16, "16 pages"],
  ])("shows %i as %s", (count, text) => {
    expect(pageCountText(count)).toBe(text);
  });
});

describe("pagesText", () => {
  it.each([
    [[8], "page 8"],
    [[3, 8], "pages 3 and 8"],
    [[1, 3, 8], "pages 1, 3 and 8"],
    [[3, 4], "pages 3 and 4"],
    [[3, 4, 5, 6, 7, 8], "pages 3 to 8"],
    [[1, 3, 4, 5, 8], "pages 1, 3 to 5 and 8"],
    [[1, 2, 3, 6, 7, 8], "pages 1 to 3 and 6 to 8"],
  ])("names %j as %s", (pages, text) => {
    expect(pagesText(pages)).toBe(text);
  });
});
