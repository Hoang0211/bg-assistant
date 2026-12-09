import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor } from "storybook/test";
import { GameList } from "@/features/games/views/game-list";
import { gameHandlers } from "@/mocks/games";

const meta = {
  title: "Games/Views/GameList",
  component: GameList,
} satisfies Meta<typeof GameList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The fixture library: a base game with an expansion, and games with and without details. */
export const Library: Story = {
  // Wait for the list, so the a11y check that runs after play sees it, not the skeleton.
  async play({ canvas }) {
    await expect(await canvas.findByRole("list", { name: "Games" })).toBeInTheDocument();
  },
};

/** A search that matches some games: the list narrows once typing stops. */
export const Searched: Story = {
  async play({ canvas, userEvent }) {
    await canvas.findByRole("list", { name: "Games" });
    await userEvent.type(canvas.getByRole("searchbox", { name: "Search by name" }), "catan");
    await waitFor(() =>
      expect(canvas.getAllByRole("link").map((link) => link.textContent)).toEqual([
        "Catan",
        "Catan: Seafarers",
      ]),
    );
  },
};

/** A search that matches nothing. */
export const NoMatches: Story = {
  async play({ canvas, userEvent }) {
    await canvas.findByRole("list", { name: "Games" });
    await userEvent.type(canvas.getByRole("searchbox", { name: "Search by name" }), "chess");
    await expect(await canvas.findByText("No games match “chess”.")).toBeInTheDocument();
  },
};

/** No games yet: no search box, and a hint at what to do. */
export const Empty: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.list.empty);
  },
  async play({ canvas }) {
    await expect(await canvas.findByText("No games yet")).toBeInTheDocument();
  },
};

/** The games are loading, for as long as the story stays open. */
export const Loading: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.list.loading);
  },
};

/** The backend can't be reached: the reason, and a way to try again. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.list.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Couldn't load your games");
  },
};
