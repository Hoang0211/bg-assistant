import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Citation, GameCard } from "@/api/types";
import { LiveReply } from "@/features/chat/components/live-reply";
import { EMPTY_REPLY, type Reply } from "@/features/chat/utils/reply";

function renderReply(fields: Partial<Reply>, earlierCitations: Citation[] = []) {
  render(<LiveReply reply={{ ...EMPTY_REPLY, ...fields }} earlierCitations={earlierCitations} />);
}

function excerpt(rulebookId: number, page: number): Citation {
  return {
    chunk_id: rulebookId * 100 + page,
    rulebook_id: rulebookId,
    game_name: "Catan",
    section_path: "Robber",
    page_start: page,
    page_end: page,
  };
}

const azul = { id: 3, name: "Azul", genres: [] } as unknown as GameCard;

describe("LiveReply", () => {
  it.each<[string, Partial<Reply>, boolean]>([
    ["while nothing shows yet", {}, true],
    ["while lookups show", { lookups: [{ name: "find_games", args: {} }] }, true],
    ["while text is written", { text: "When" }, true],
    ["not once the reply is done", { text: "When a 7", status: "done" }, false],
    ["not once the reply has failed", { status: "failed", error: "No." }, false],
    ["not once the reply is stopped", { text: "When a 7", status: "stopped" }, false],
  ])("says it's working %s", (_, fields, working) => {
    renderReply(fields);

    expect(screen.queryByRole("status") !== null).toBe(working);
  });

  it.each<[string, Reply["status"], boolean]>([
    ["not while the reply is written", "streaming", false],
    ["once the reply is done", "done", true],
    ["not for a reply stopped", "stopped", false],
    ["not for a reply failed", "failed", false],
  ])("shows the recommended games %s", (_, status, shown) => {
    renderReply({
      text: "Azul plays in 30 minutes.",
      recommendations: { games: [azul], total: 1, relaxed: [] },
      status,
    });

    expect(screen.queryByRole("list", { name: "Recommended games" }) !== null).toBe(shown);
  });

  it("lists the lookups, in order", () => {
    renderReply({
      lookups: [
        { name: "find_games", args: { query: "catan" } },
        { name: "search_rules", args: { query: "robber" } },
      ],
    });

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      'Looking up the game "catan"',
      'Searching the rules for "robber"',
    ]);
  });

  it.each<[string, Partial<Reply>, boolean]>([
    ["while no text shows", {}, true],
    ["not once text shows", { text: "When" }, false],
    ["after a failure before any text", { status: "failed", error: "No." }, true],
  ])("shows the lookups %s", (_, fields, shown) => {
    renderReply({ lookups: [{ name: "find_games", args: { query: "catan" } }], ...fields });

    expect(screen.queryByRole("list", { name: "Lookups" }) !== null).toBe(shown);
  });

  it("links its citations to its own excerpts first, then the earlier ones", () => {
    renderReply({ text: "[Catan p. 8] and [Catan p. 12]", citations: [excerpt(1, 8)] }, [
      excerpt(2, 8),
      excerpt(2, 12),
    ]);

    expect(
      screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["[Catan p. 8]", "/rulebooks/1?page=8"],
      ["[Catan p. 12]", "/rulebooks/2?page=12"],
    ]);
  });

  it("shows why it failed", () => {
    renderReply({ text: "When a 7", status: "failed", error: "Something went wrong. Try again." });

    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  });
});
