import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { EditGame } from "@/features/games/views/edit-game";
import { gameHandlers } from "@/mocks/games";

const meta = {
  title: "Games/Views/EditGame",
  component: EditGame,
  args: { gameId: 1 },
} satisfies Meta<typeof EditGame>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A base game with an expansion, filled in. */
export const BaseGame: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByLabelText("Name")).toHaveValue("Catan");
  },
};

/** An expansion, with its base game chosen. */
export const Expansion: Story = {
  args: { gameId: 2 },
  async play({ canvas }) {
    await expect(await canvas.findByLabelText("Base game")).toHaveValue("1");
  },
};

/** The backend refused the change: its reason above the form. */
export const SaveRefused: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.update.ruleViolation);
  },
  async play({ canvas, userEvent }) {
    await canvas.findByLabelText("Name");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "a game with expansions cannot become an expansion",
    );
  },
};

/** No game with this id. */
export const NotFound: Story = {
  args: { gameId: 99 },
  async play({ canvas }) {
    await expect(await canvas.findByText("This game isn't in your library")).toBeInTheDocument();
  },
};

/** The game is loading, for as long as the story stays open. */
export const Loading: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.get.loading);
  },
};

/** The backend can't be reached: the reason, and a way to try again. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.get.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  },
};
