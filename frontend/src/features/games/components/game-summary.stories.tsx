import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { GameRead } from "@/api/types";
import { ExpansionNote, GenreBadges } from "@/features/games/components/game-summary";
import { games } from "@/mocks/fixtures";

const SEAFARERS = games.find((game) => game.name === "Catan: Seafarers")!;
const WITHOUT_BASE: GameRead = { ...SEAFARERS, base_game_id: null };

const meta = {
  title: "Games/Components/GameSummary",
  component: ExpansionNote,
  args: { game: SEAFARERS, baseName: "Catan", loading: false },
} satisfies Meta<typeof ExpansionNote>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An expansion's note on a list card: the base game's name as text. */
export const ExpansionOf: Story = {};

/** On the game's page: the base game's name links to its page. */
export const ExpansionOfLinked: Story = { args: { linked: true } };

/** The games list, which has the base game's name, is still loading. */
export const BaseNameLoading: Story = { args: { baseName: undefined, loading: true } };

/** On the game's page when the games list failed: the link still works, without the name. */
export const BaseNameFailed: Story = { args: { baseName: undefined, linked: true } };

/** An expansion whose base game isn't in the library. */
export const WithoutBase: Story = { args: { game: WITHOUT_BASE, baseName: undefined } };

/** A game's genres, as the list cards and the game's page show them. */
export const Genres: Story = {
  render: () => <GenreBadges genres={["strategy", "trading"]} />,
};
