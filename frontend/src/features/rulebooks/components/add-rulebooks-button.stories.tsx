import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { AddRulebooksButton } from "@/features/rulebooks/components/add-rulebooks-button";

const meta = {
  title: "Rulebooks/Components/AddRulebooksButton",
  component: AddRulebooksButton,
  args: { onFiles: fn() },
} satisfies Meta<typeof AddRulebooksButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The button, which opens the file picker. */
export const Default: Story = {};

/** Reached with Tab: the button shows its focus ring. */
export const Focused: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.tab();
    await expect(canvas.getByLabelText("Add rulebooks")).toHaveFocus();
  },
};
