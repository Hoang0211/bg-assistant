import { describe, expect, it } from "vitest";
import { pageCountText } from "@/features/rulebooks/utils/pages";

describe("pageCountText", () => {
  it.each([
    [1, "1 page"],
    [2, "2 pages"],
    [16, "16 pages"],
  ])("shows %i as %s", (count, text) => {
    expect(pageCountText(count)).toBe(text);
  });
});
