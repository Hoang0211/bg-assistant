import { describe, expect, it, vi } from "vitest";
import EditGamePage from "@/app/games/[id]/edit/page";
import { EditGame } from "@/features/games/views/edit-game";

// Next's notFound() stops rendering by throwing; this one throws something a test can see.
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

function open(id: string) {
  return EditGamePage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
}

describe("EditGamePage", () => {
  it("shows the form for the game with that id", async () => {
    const page = await open("12");

    expect(page.type).toBe(EditGame);
    expect(page.props).toEqual({ gameId: 12 });
  });

  // Every id that's refused is in gameIdOrNotFound's tests.
  it("shows the not-found page for an id that can't be a game's", async () => {
    await expect(open("abc")).rejects.toThrow("not found");
  });
});
