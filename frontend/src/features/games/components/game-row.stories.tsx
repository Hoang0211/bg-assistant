import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { GameRead } from "@/api/types";
import { GameRow } from "@/features/games/components/game-row";
import { games } from "@/mocks/fixtures";

function fixtureGame(name: string): GameRead {
  return games.find((game) => game.name === name)!;
}

const meta = {
  title: "Games/Components/GameRow",
  component: GameRow,
  args: { game: fixtureGame("Catan"), baseName: undefined, baseLoading: false },
  // A card is a list item, so it's shown inside a list.
  decorators: [
    (Story) => (
      <ul>
        <Story />
      </ul>
    ),
  ],
} satisfies Meta<typeof GameRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A base game with every fact and its genres. */
export const BaseGame: Story = {};

/** An expansion, naming its base game. */
export const Expansion: Story = {
  args: { game: fixtureGame("Catan: Seafarers"), baseName: "Catan" },
};

/** A game with only its name known. */
export const NameOnly: Story = {
  args: {
    game: {
      ...fixtureGame("Pandemic"),
      min_players: null,
      max_players: null,
      min_play_time_minutes: null,
      max_play_time_minutes: null,
      min_age: null,
      genres: [],
    },
  },
};
