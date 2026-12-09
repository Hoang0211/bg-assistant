import { describe, expect, it, vi } from "vitest";
import RulebookPage from "@/app/rulebooks/[id]/page";
import { RulebookDetail } from "@/features/rulebooks/views/rulebook-detail";

// Next's notFound() stops rendering by throwing; this one throws something a test can see.
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

function open(id: string) {
  return RulebookPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
}

describe("RulebookPage", () => {
  it("shows the rulebook with that id", async () => {
    const page = await open("12");

    expect(page.type).toBe(RulebookDetail);
    expect(page.props).toEqual({ rulebookId: 12 });
  });

  // Every id that's refused is in parsePositiveInt's tests.
  it("shows the not-found page for an id that can't be a rulebook's", async () => {
    await expect(open("abc")).rejects.toThrow("not found");
  });
});
