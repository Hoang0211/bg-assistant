import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { NotInLibrary } from "@/features/games/components/not-in-library";

const meta = {
  title: "Games/Components/NotInLibrary",
  component: NotInLibrary,
} satisfies Meta<typeof NotInLibrary>;

export default meta;
type Story = StoryObj<typeof meta>;

/** No game with the page's id, with a way back to the games. */
export const Default: Story = {
  async play({ canvas }) {
    await expect(canvas.getByRole("link", { name: "Back to games" })).toHaveAttribute(
      "href",
      "/games",
    );
  },
};
