import { describe, expect, it, vi } from "vitest";
import GamePage from "@/app/games/[id]/page";
import { GameDetail } from "@/features/games/views/game-detail";

// Next's notFound() stops rendering by throwing; this one throws something a test can see.
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

function open(id: string) {
  return GamePage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
}

describe("GamePage", () => {
  it("shows the game with that id", async () => {
    const page = await open("12");

    expect(page.type).toBe(GameDetail);
    expect(page.props).toEqual({ gameId: 12 });
  });

  it.each(["abc", "0", "007", "1.5", "-1", "1e3", " 1"])(
    "shows the not-found page for an id that can't be a game's: %j",
    async (id) => {
      await expect(open(id)).rejects.toThrow("not found");
    },
  );
});
