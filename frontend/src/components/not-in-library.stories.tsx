import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { NotInLibrary } from "@/components/not-in-library";

const meta = {
  title: "Shared/NotInLibrary",
  component: NotInLibrary,
  args: { item: "game" },
} satisfies Meta<typeof NotInLibrary>;

export default meta;
type Story = StoryObj<typeof meta>;

/** No game with the page's id, with a way back to the games. */
export const Game: Story = {
  async play({ canvas }) {
    await expect(canvas.getByText("This game isn't in your library")).toBeInTheDocument();
    await expect(canvas.getByRole("link", { name: "Back to games" })).toHaveAttribute(
      "href",
      "/games",
    );
  },
};

/** No rulebook with the page's id, with a way back to the rulebooks. */
export const Rulebook: Story = {
  args: { item: "rulebook" },
  async play({ canvas }) {
    await expect(canvas.getByText("This rulebook isn't in your library")).toBeInTheDocument();
    await expect(canvas.getByRole("link", { name: "Back to rulebooks" })).toHaveAttribute(
      "href",
      "/rulebooks",
    );
  },
};
