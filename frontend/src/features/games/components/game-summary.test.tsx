import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GameRead } from "@/api/types";
import { ExpansionNote, GenreBadges } from "@/features/games/components/game-summary";
import { games } from "@/mocks/fixtures";

const SEAFARERS = games.find((game) => game.name === "Catan: Seafarers")!;
const WITHOUT_BASE: GameRead = { ...SEAFARERS, base_game_id: null };

describe("ExpansionNote", () => {
  it("names the base game", () => {
    const { container } = render(
      <ExpansionNote game={SEAFARERS} baseName="Catan" loading={false} />,
    );

    expect(container).toHaveTextContent(/^Expansion · Catan$/);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("links the base game's name to its page", () => {
    render(<ExpansionNote game={SEAFARERS} baseName="Catan" loading={false} linked />);

    expect(screen.getByRole("link", { name: "Catan" })).toHaveAttribute("href", "/games/1");
  });

  it.each([false, true])(
    "shows a placeholder for the name while the games list loads, linked: %s",
    (linked) => {
      const { container } = render(
        <ExpansionNote game={SEAFARERS} baseName={undefined} loading linked={linked} />,
      );

      // The grey bar has no text: screen readers read "loading" in its place.
      expect(container).toHaveTextContent(/^Expansion · loading$/);
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    },
  );

  it("says only that it's an expansion when the games list failed", () => {
    const { container } = render(
      <ExpansionNote game={SEAFARERS} baseName={undefined} loading={false} />,
    );

    expect(container).toHaveTextContent(/^Expansion$/);
  });

  it("still links to the base game when the games list failed", () => {
    render(<ExpansionNote game={SEAFARERS} baseName={undefined} loading={false} linked />);

    expect(screen.getByRole("link", { name: "base game" })).toHaveAttribute("href", "/games/1");
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])("says the base game isn't added, loading: %s, linked: %s", (loading, linked) => {
    const { container } = render(
      <ExpansionNote game={WITHOUT_BASE} baseName={undefined} loading={loading} linked={linked} />,
    );

    expect(container).toHaveTextContent(/^Expansion · base game not added$/);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("GenreBadges", () => {
  it("lists each genre", () => {
    render(<GenreBadges genres={["strategy", "trading"]} />);

    const genres = within(screen.getByRole("list", { name: "Genres" })).getAllByRole("listitem");
    expect(genres.map((genre) => genre.textContent)).toEqual(["strategy", "trading"]);
  });

  it("shows nothing for a game without genres", () => {
    const { container } = render(<GenreBadges genres={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
