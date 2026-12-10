import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { ChatScope, GameRead } from "@/api/types";
import { ScopeSelector } from "@/features/chat/components/scope-selector";
import { createTestQueryClient } from "@/lib/query-client";
import { games } from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";
import { url } from "@/mocks/responses";
import { server } from "@/mocks/server";

const LOCKED =
  "To ask about another game or expansion, name it in your message, or start a new chat.";

// Catan (1) has Seafarers (2) in the fixtures; this expansion's base game isn't in the library.
const ORPHAN: GameRead = { ...games[2], id: 9, name: "Lone Expansion", base_game_id: null };

function renderSelector(scope: ChatScope, { locked = false }: { locked?: boolean } = {}) {
  const onChange = vi.fn();
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ScopeSelector scope={scope} locked={locked} onChange={onChange} />
    </QueryClientProvider>,
  );
  return onChange;
}

async function gameSelect() {
  const select = screen.getByRole("combobox", { name: "Game" });
  await within(select).findByRole("option", { name: "Catan" });
  return select;
}

describe("ScopeSelector", () => {
  it("offers base games and expansions without their base game", async () => {
    server.use(http.get(url("/games"), () => HttpResponse.json<GameRead[]>([...games, ORPHAN])));
    renderSelector({ game_id: null, expansion_ids: [] });

    const options = within(await gameSelect()).getAllByRole("option");

    expect(options.map((option) => option.textContent)).toEqual([
      "None: the assistant asks",
      "Azul",
      "Catan",
      "Pandemic",
      "Lone Expansion",
    ]);
  });

  it.each([
    ["1", { game_id: 1, expansion_ids: [] }],
    ["", { game_id: null, expansion_ids: [] }],
  ])("changes the game to %o, clearing the expansions", async (value, expected) => {
    const onChange = renderSelector({ game_id: 3, expansion_ids: [7] });

    fireEvent.change(await gameSelect(), { target: { value } });

    expect(onChange).toHaveBeenCalledWith(expected);
  });

  it("offers the chosen game's expansions, adding and removing them", async () => {
    const onChange = renderSelector({ game_id: 1, expansion_ids: [2] });

    const seafarers = await screen.findByRole("checkbox", { name: "Catan: Seafarers" });
    expect(seafarers).toBeChecked();
    fireEvent.click(seafarers);

    expect(onChange).toHaveBeenCalledWith({ game_id: 1, expansion_ids: [] });
  });

  it("adds an expansion to those in play", async () => {
    const onChange = renderSelector({ game_id: 1, expansion_ids: [] });

    fireEvent.click(await screen.findByRole("checkbox", { name: "Catan: Seafarers" }));

    expect(onChange).toHaveBeenCalledWith({ game_id: 1, expansion_ids: [2] });
  });

  it("says under the expansions that none ticked means the base game only", async () => {
    renderSelector({ game_id: 1, expansion_ids: [] });

    expect(
      await screen.findByRole("group", { name: "Expansions in play" }),
    ).toHaveAccessibleDescription(
      "Tick the expansions you play with. With none ticked, answers cover the base game only.",
    );
    expect(screen.queryByText(/name it in your message/)).not.toBeInTheDocument();
  });

  it.each([
    ["a game without any", 3],
    ["no game", null],
  ])("offers no expansions for %s", async (_, gameId) => {
    renderSelector({ game_id: gameId, expansion_ids: [] });

    await gameSelect();

    expect(screen.queryByRole("group", { name: "Expansions in play" })).not.toBeInTheDocument();
    expect(screen.queryByText(/With none ticked/)).not.toBeInTheDocument();
  });

  it("locks the game and its expansions, saying how to ask about another", async () => {
    renderSelector({ game_id: 1, expansion_ids: [2] }, { locked: true });

    const seafarers = await screen.findByRole("checkbox", { name: "Catan: Seafarers" });
    expect(seafarers).toBeChecked();
    expect(seafarers).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("combobox", { name: "Game" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Game" })).toHaveAccessibleDescription(LOCKED);
    expect(screen.getByRole("group", { name: "Expansions in play" })).toHaveAccessibleDescription(
      LOCKED,
    );
    expect(screen.queryByText(/With none ticked/)).not.toBeInTheDocument();
  });

  it("says when the games couldn't load", async () => {
    server.use(gameHandlers.list.unreachable);
    renderSelector({ game_id: null, expansion_ids: [] });

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load your games.");
  });
});
