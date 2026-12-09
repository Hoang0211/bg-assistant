import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { http, HttpResponse } from "msw";
import { expect } from "storybook/test";
import type { GameRead } from "@/api/types";
import { GameDetail } from "@/features/games/views/game-detail";
import { games } from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";
import { url } from "@/mocks/responses";

const meta = {
  title: "Games/Views/GameDetail",
  component: GameDetail,
  args: { gameId: 1 },
} satisfies Meta<typeof GameDetail>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A base game with every detail filled in and an expansion. */
export const BaseGame: Story = {
  // Wait for the expansions, so the a11y check that runs after play sees the whole page.
  async play({ canvas }) {
    await expect(await canvas.findByRole("region", { name: "Expansions" })).toBeInTheDocument();
  },
};

/** An expansion, linking to its base game. */
export const Expansion: Story = {
  args: { gameId: 2 },
  async play({ canvas }) {
    await expect(await canvas.findByRole("link", { name: "Catan" })).toBeInTheDocument();
  },
};

/** An expansion whose base game isn't in the library. */
export const ExpansionWithoutBase: Story = {
  args: { gameId: 2 },
  beforeEach({ msw }) {
    msw.use(
      http.get(url("/games/:gameId"), () =>
        HttpResponse.json<GameRead>({ ...games[2], base_game_id: null }),
      ),
    );
  },
  async play({ canvas }) {
    await expect(await canvas.findByText("Expansion · base game not added")).toBeInTheDocument();
  },
};

/** A game with no publisher, year, description or expansions. */
export const FewDetails: Story = {
  args: { gameId: 4 },
  async play({ canvas }) {
    await expect(
      await canvas.findByRole("heading", { level: 1, name: "Pandemic" }),
    ).toBeInTheDocument();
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
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Couldn't load this game");
  },
};
