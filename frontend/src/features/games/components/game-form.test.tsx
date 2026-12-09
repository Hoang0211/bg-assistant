import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi, type Mock } from "vitest";
import { ApiError } from "@/api/client";
import type { GameCreate } from "@/api/types";
import { GameForm } from "@/features/games/components/game-form";
import { EMPTY_GAME_VALUES, valuesFromGame } from "@/features/games/utils/game-form";
import { games } from "@/mocks/fixtures";

const CATAN = games.find((game) => game.name === "Catan")!;
const SEAFARERS = games.find((game) => game.name === "Catan: Seafarers")!;

type Save = Mock<(game: GameCreate) => Promise<unknown>>;

/** Render the form with these props; `save` succeeds unless the props give another. */
function renderForm(props: Partial<ComponentProps<typeof GameForm>> = {}): Save {
  const save: Save = vi.fn().mockResolvedValue(undefined);
  render(
    <GameForm
      defaultValues={EMPTY_GAME_VALUES}
      library={games}
      save={save}
      submitLabel="Add game"
      cancelHref="/games"
      {...props}
    />,
  );
  return save;
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Add game" }));
}

/** What `save` was last sent. */
function sent(save: Save): GameCreate {
  return save.mock.lastCall![0];
}

function expansionBox() {
  return screen.getByRole("checkbox", { name: "This is an expansion" });
}

function baseGameNames() {
  return within(screen.getByLabelText("Base game"))
    .getAllByRole("option")
    .map((option) => option.textContent);
}

describe("GameForm", () => {
  it("sends the game as filled in", async () => {
    const save = renderForm();

    fill("Name", " Azul ");
    fill("Description", "Draft tiles.");
    fill("Fewest players", "2");
    fill("Most players", "4");
    fill("Shortest play time (minutes)", "30");
    fill("Minimum age", "8");
    fill("Year published", "2017");
    fill("Genres", "Abstract");
    fireEvent.keyDown(screen.getByLabelText("Genres"), { key: "Enter" });
    fill("Publisher", "Plan B");
    submit();

    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(sent(save)).toEqual({
      name: "Azul",
      description: "Draft tiles.",
      is_expansion: false,
      base_game_id: null,
      min_players: 2,
      max_players: 4,
      min_age: 8,
      min_play_time_minutes: 30,
      max_play_time_minutes: null,
      year: 2017,
      genres: ["abstract"],
      publisher: "Plan B",
    });
  });

  it("fills in a game being edited, and sends it back unchanged", async () => {
    const save = renderForm({ defaultValues: valuesFromGame(CATAN), submitLabel: "Save" });

    expect(screen.getByLabelText("Name")).toHaveValue("Catan");
    expect(screen.getByLabelText("Most players")).toHaveValue("4");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(sent(save)).toMatchObject({ name: "Catan", genres: ["strategy", "trading"] });
  });

  it("suggests the library's genres, and says how to add one", () => {
    renderForm();

    const genres = screen.getByLabelText("Genres");
    expect(genres).toHaveAccessibleDescription("Press Enter after each genre.");
    const list = document.getElementById(genres.getAttribute("list")!)!;
    expect([...list.querySelectorAll("option")].map((option) => option.value)).toEqual([
      "abstract",
      "cooperative",
      "family",
      "strategy",
      "trading",
    ]);
  });

  it("says what's wrong under each field, and sends nothing", async () => {
    const save = renderForm();

    fill("Fewest players", "4");
    fill("Most players", "2");
    submit();

    const name = screen.getByLabelText("Name");
    await waitFor(() => expect(name).toHaveAttribute("aria-invalid", "true"));
    expect(name).toHaveAccessibleDescription("Enter a name.");
    expect(screen.getByLabelText("Most players")).toHaveAccessibleDescription(
      "Can't be fewer than the fewest players.",
    );
    expect(screen.getByLabelText("Fewest players")).not.toHaveAttribute("aria-invalid");
    expect(save).not.toHaveBeenCalled();
  });

  it("asks for a base game only for an expansion, offering base games only", () => {
    renderForm();

    expect(screen.queryByLabelText("Base game")).not.toBeInTheDocument();
    fireEvent.click(expansionBox());

    expect(baseGameNames()).toEqual(["Not in your library", "Azul", "Catan", "Pandemic"]);
    expect(screen.getByLabelText("Base game")).toHaveAccessibleDescription(
      "Choose “Not in your library” if you haven't added its base game.",
    );
  });

  it("sends the base game chosen", async () => {
    const save = renderForm();

    fill("Name", "Seafarers");
    fireEvent.click(expansionBox());
    fill("Base game", String(CATAN.id));
    submit();

    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(sent(save)).toMatchObject({ is_expansion: true, base_game_id: CATAN.id });
  });

  it("fills in an expansion's base game", () => {
    renderForm({ defaultValues: valuesFromGame(SEAFARERS), gameId: SEAFARERS.id });

    expect(expansionBox()).toBeChecked();
    expect(screen.getByLabelText("Base game")).toHaveValue(String(CATAN.id));
  });

  it("doesn't offer a game as its own base game", () => {
    renderForm({ defaultValues: valuesFromGame(CATAN), gameId: CATAN.id });

    fireEvent.click(expansionBox());

    expect(baseGameNames()).toEqual(["Not in your library", "Azul", "Pandemic"]);
  });

  it("can't make a game with expansions an expansion, and says why", () => {
    renderForm({ defaultValues: valuesFromGame(CATAN), gameId: CATAN.id, hasExpansions: true });

    expect(expansionBox()).toHaveAttribute("aria-disabled", "true");
    expect(expansionBox()).toHaveAccessibleDescription("It has expansions, so it can't be one.");
  });

  it("can't be sent twice while the first is on its way", async () => {
    renderForm({ save: () => new Promise(() => {}) });

    fill("Name", "Azul");
    submit();

    expect(await screen.findByRole("button", { name: "Saving…" })).toBeDisabled();
  });

  it("puts the backend's message for a field under it", async () => {
    const refused = new ApiError(422, {
      detail: [
        { loc: ["body", "name"], msg: "String should have at most 200 characters", type: "x" },
      ],
    });
    renderForm({ save: vi.fn().mockRejectedValue(refused) });

    fill("Name", "Azul");
    submit();

    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
        "String should have at most 200 characters",
      ),
    );
  });

  it("says above the form why a save was refused", async () => {
    const refused = new ApiError(422, { detail: "the base game is itself an expansion" });
    renderForm({ save: vi.fn().mockRejectedValue(refused) });

    fill("Name", "Azul");
    submit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save the game");
    expect(alert).toHaveTextContent("the base game is itself an expansion");
  });
});
