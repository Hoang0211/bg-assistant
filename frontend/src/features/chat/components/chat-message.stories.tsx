import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { ChatMessage } from "@/features/chat/components/chat-message";
import { conversationDetails } from "@/mocks/fixtures";

const [robber, recommendation] = conversationDetails;

const meta = {
  title: "Chat/Components/ChatMessage",
  component: ChatMessage,
  args: { message: robber.messages[0], citations: [] },
} satisfies Meta<typeof ChatMessage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What the user wrote. */
export const User: Story = {
  async play({ canvas }) {
    await expect(canvas.getByText("How does the robber work?")).toBeVisible();
  },
};

/** A rules answer, its citation a link to the rulebook's page. */
export const RulesAnswer: Story = {
  args: { message: robber.messages[1], citations: robber.messages[1].citations },
  async play({ canvas }) {
    await expect(canvas.getByRole("link", { name: "[Catan p. 8]" })).toBeVisible();
  },
};

/** An answer from the web, labelled, with its sources. */
export const WebAnswer: Story = {
  args: { message: robber.messages[3] },
  async play({ canvas }) {
    await expect(canvas.getByText(/From the web, not your rulebook/)).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Catan FAQ" })).toBeVisible();
  },
};

/** A recommendation, with a card for each game. */
export const Recommendation: Story = {
  args: { message: recommendation.messages[1] },
  async play({ canvas }) {
    await expect(canvas.getByRole("link", { name: "Pandemic" })).toBeVisible();
  },
};
