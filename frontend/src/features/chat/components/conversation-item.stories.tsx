import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { ConversationItem } from "@/features/chat/components/conversation-item";
import { conversations } from "@/mocks/fixtures";

// A title short enough to show whole.
const ROBBER = { ...conversations[0], title: "Robber rules" };

const meta = {
  title: "Chat/Components/ConversationItem",
  component: ConversationItem,
  args: { conversation: ROBBER, current: false, onOpen: fn() },
  // An item is shown in a list as wide as the sidebar's.
  decorators: [
    (Story) => (
      <ul className="w-60">
        <Story />
      </ul>
    ),
  ],
} satisfies Meta<typeof ConversationItem>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Chat: Story = {};

/** The chat open. */
export const Current: Story = {
  args: { current: true },
};

/** A title too long for the list, cut short. */
export const LongTitle: Story = {
  args: {
    conversation: {
      ...ROBBER,
      title: "What happens to the robber when a 7 is rolled and nobody has more than 7 cards?",
    },
  },
};

/** Rename pressed: the title is edited in the link's place. */
export const Renaming: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: `Rename ${ROBBER.title}` }));
    await expect(canvas.getByRole("textbox", { name: "Chat title" })).toHaveFocus();
  },
};
