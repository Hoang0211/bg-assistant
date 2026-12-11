import { describe, expect, it } from "vitest";
import { lookupText } from "@/features/chat/utils/lookups";

describe("lookupText", () => {
  it.each([
    ["find_games", { query: "catan" }, 'Looking up the game "catan"'],
    ["find_games", {}, "Looking up the game"],
    ["search_rules", { game_id: 1, query: "robber" }, 'Searching the rules for "robber"'],
    ["search_rules", { query: 3 }, "Searching the rules"],
    ["something_else", { query: "x" }, "Looking something up"],
  ])("says %s with %o as %s", (name, args, expected) => {
    expect(lookupText({ name, args })).toBe(expected);
  });
});
