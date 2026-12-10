import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GameCard } from "@/api/types";
import { LiveReply } from "@/features/chat/components/live-reply";
import { EMPTY_REPLY, type Reply } from "@/features/chat/utils/reply";

function renderReply(fields: Partial<Reply>) {
  render(<LiveReply reply={{ ...EMPTY_REPLY, ...fields }} />);
}

const azul = { id: 3, name: "Azul", genres: [] } as unknown as GameCard;

describe("LiveReply", () => {
  it.each<[string, Partial<Reply>, boolean]>([
    ["while nothing else shows yet", {}, true],
    ["not once a lookup shows", { lookups: [{ name: "find_games", args: {} }] }, false],
    ["not once text shows", { text: "When" }, false],
    ["not once games show", { recommendations: { games: [azul], total: 1, relaxed: [] } }, false],
    ["not once the reply has ended", { status: "failed", error: "No." }, false],
  ])("says it's thinking %s", (_, fields, thinking) => {
    renderReply(fields);

    expect(screen.queryByText("Thinking…") !== null).toBe(thinking);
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

  it("shows why it failed", () => {
    renderReply({ text: "When a 7", status: "failed", error: "Something went wrong. Try again." });

    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  });
});
