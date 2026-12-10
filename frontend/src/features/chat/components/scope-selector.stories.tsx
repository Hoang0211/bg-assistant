import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { ScopeSelector } from "@/features/chat/components/scope-selector";
import { gameHandlers } from "@/mocks/games";

const meta = {
  title: "Chat/Components/ScopeSelector",
  component: ScopeSelector,
  args: { scope: { game_id: null, expansion_ids: [] }, disabled: false, onChange: fn() },
} satisfies Meta<typeof ScopeSelector>;

export default meta;
type Story = StoryObj<typeof meta>;

/** No game chosen: the assistant asks which one when it needs to. */
export const NoGame: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole("option", { name: "Catan" })).toBeInTheDocument();
  },
};

/** A game with expansions, one of them in play. */
export const WithExpansions: Story = {
  args: { scope: { game_id: 1, expansion_ids: [2] } },
  async play({ canvas }) {
    await expect(await canvas.findByRole("checkbox", { name: "Catan: Seafarers" })).toBeChecked();
  },
};

/** While a reply is written, or a question waits. */
export const Disabled: Story = {
  args: { scope: { game_id: 1, expansion_ids: [] }, disabled: true },
  async play({ canvas }) {
    await expect(canvas.getByRole("combobox", { name: "Game" })).toBeDisabled();
  },
};

/** A change the backend refused. */
export const Refused: Story = {
  args: {
    error: "the conversation is waiting on a question: answer it before changing the game",
  },
  async play({ canvas }) {
    await expect(canvas.getByRole("alert")).toHaveTextContent("answer it before changing the game");
  },
};

/** The games couldn't load. */
export const GamesUnreachable: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.list.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Couldn't load your games.");
  },
};
