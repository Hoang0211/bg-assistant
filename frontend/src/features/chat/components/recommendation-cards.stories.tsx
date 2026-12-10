import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { RecommendationCards } from "@/features/chat/components/recommendation-cards";
import { conversationDetails } from "@/mocks/fixtures";

const games = conversationDetails[1].messages[1].recommendations!.games;

const meta = {
  title: "Chat/Components/RecommendationCards",
  component: RecommendationCards,
  args: { games },
} satisfies Meta<typeof RecommendationCards>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The games found, best first, each linking to its page. */
export const Games: Story = {
  async play({ canvas }) {
    await expect(canvas.getByRole("link", { name: "Azul" })).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Pandemic" })).toBeVisible();
  },
};

/** A game whose players, play time and age aren't known: no facts line. */
export const UnknownFacts: Story = {
  args: {
    games: [
      {
        ...games[0],
        min_players: null,
        max_players: null,
        min_play_time_minutes: null,
        max_play_time_minutes: null,
        min_age: null,
      },
    ],
  },
  async play({ canvas }) {
    await expect(canvas.getByRole("link", { name: "Azul" })).toBeVisible();
  },
};
