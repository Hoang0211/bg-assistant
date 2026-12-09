import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GameRead } from "@/api/types";
import { GameRow } from "@/features/games/components/game-row";
import { games } from "@/mocks/fixtures";

function fixtureGame(name: string): GameRead {
  return games.find((game) => game.name === name)!;
}

/** Render one card, inside the list it belongs to. */
function renderRow(game: GameRead, baseName?: string) {
  render(
    <ul>
      <GameRow game={game} baseName={baseName} baseLoading={false} />
    </ul>,
  );
}

describe("GameRow", () => {
  it("names the game, linking to its page", () => {
    renderRow(fixtureGame("Catan"));

    expect(screen.getByRole("heading", { level: 2, name: "Catan" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Catan" })).toHaveAttribute("href", "/games/1");
  });

  it("shows the game's players, play time, age and genres", () => {
    renderRow(fixtureGame("Catan"));

    expect(screen.getByText("3–4 players · 60–120 min · Age 10+")).toBeInTheDocument();
    const genres = within(screen.getByRole("list", { name: "Genres" })).getAllByRole("listitem");
    expect(genres.map((genre) => genre.textContent)).toEqual(["strategy", "trading"]);
  });

  it("says what an expansion is an expansion of, as text", () => {
    renderRow(fixtureGame("Catan: Seafarers"), "Catan");

    expect(screen.getByText("Expansion · Catan")).toBeInTheDocument();
    // The card is one link, to the expansion: the base game's name isn't a second one.
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("says nothing about expansions for a base game", () => {
    renderRow(fixtureGame("Catan"));

    expect(screen.queryByText(/Expansion/)).not.toBeInTheDocument();
  });

  it("leaves out the facts line and genres when none are known", () => {
    const bare: GameRead = {
      ...fixtureGame("Pandemic"),
      min_players: null,
      max_players: null,
      min_play_time_minutes: null,
      max_play_time_minutes: null,
      min_age: null,
      genres: [],
    };
    renderRow(bare);

    // Only the heading is left: no empty facts paragraph, no empty genre list.
    expect(screen.getByRole("listitem").querySelectorAll("p, ul")).toHaveLength(0);
  });
});
