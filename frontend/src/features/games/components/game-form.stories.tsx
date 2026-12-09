import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { ApiError } from "@/api/client";
import { GameForm } from "@/features/games/components/game-form";
import { EMPTY_GAME_VALUES, valuesFromGame } from "@/features/games/utils/game-form";
import { games } from "@/mocks/fixtures";

const CATAN = games.find((game) => game.name === "Catan")!;
const SEAFARERS = games.find((game) => game.name === "Catan: Seafarers")!;

const meta = {
  title: "Games/Components/GameForm",
  component: GameForm,
  args: {
    defaultValues: EMPTY_GAME_VALUES,
    library: games,
    save: fn(async () => {}),
    submitLabel: "Add game",
    cancelHref: "/games",
  },
} satisfies Meta<typeof GameForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A new game: every field empty. */
export const Empty: Story = {};

/** A base game with expansions: it can't become one. */
export const EditingBaseGame: Story = {
  args: {
    defaultValues: valuesFromGame(CATAN),
    submitLabel: "Save",
    gameId: CATAN.id,
    hasExpansions: true,
  },
};

/** An expansion, with its base game chosen. */
export const EditingExpansion: Story = {
  args: { defaultValues: valuesFromGame(SEAFARERS), submitLabel: "Save", gameId: SEAFARERS.id },
};

/** Sent with no name and a range the wrong way round: each field says what's wrong. */
export const Invalid: Story = {
  async play({ canvas, userEvent, args }) {
    await userEvent.type(canvas.getByLabelText("Fewest players"), "4");
    await userEvent.type(canvas.getByLabelText("Most players"), "2");
    await userEvent.click(canvas.getByRole("button", { name: "Add game" }));
    await expect(await canvas.findByText("Enter a name.")).toBeInTheDocument();
    await expect(canvas.getByText("Can't be fewer than the fewest players.")).toBeInTheDocument();
    await expect(args.save).not.toHaveBeenCalled();
  },
};

/** The backend refused the save: its reason above the form. */
export const SaveRefused: Story = {
  args: {
    save: fn(async () => {
      throw new ApiError(422, { detail: "the base game is itself an expansion" });
    }),
  },
  async play({ canvas, userEvent }) {
    await userEvent.type(canvas.getByLabelText("Name"), "Seafarers");
    await userEvent.click(canvas.getByRole("button", { name: "Add game" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "the base game is itself an expansion",
    );
  },
};
