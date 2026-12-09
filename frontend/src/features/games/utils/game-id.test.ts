import { describe, expect, it, vi } from "vitest";
import { gameIdOrNotFound } from "@/features/games/utils/game-id";

// Next's notFound() stops rendering by throwing; this one throws something a test can see.
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

describe("gameIdOrNotFound", () => {
  it("reads a game's id", () => {
    expect(gameIdOrNotFound("12")).toBe(12);
  });

  it.each(["abc", "0", "007", "1.5", "-1", "1e3", " 1"])(
    "shows the not-found page for an id that can't be a game's: %j",
    (id) => {
      expect(() => gameIdOrNotFound(id)).toThrow("not found");
    },
  );
});
