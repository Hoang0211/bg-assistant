import { describe, expect, it } from "vitest";
import { capitalized } from "@/lib/text";

describe("capitalized", () => {
  it.each([
    ["page 3", "Page 3"],
    ["Connection error.", "Connection error."],
    ["3 pages in a row couldn't be read", "3 pages in a row couldn't be read"],
    ["", ""],
  ])("turns %j into %j", (text, expected) => {
    expect(capitalized(text)).toBe(expected);
  });
});
