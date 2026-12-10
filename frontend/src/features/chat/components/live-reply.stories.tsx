import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { LiveReply } from "@/features/chat/components/live-reply";
import { CUT_OFF_ERROR, EMPTY_REPLY } from "@/features/chat/utils/reply";
import { conversationDetails } from "@/mocks/fixtures";

const answer = conversationDetails[0].messages[1];
const recommendation = conversationDetails[1].messages[1];

const meta = {
  title: "Chat/Components/LiveReply",
  component: LiveReply,
  args: { reply: EMPTY_REPLY, earlierCitations: [] },
} satisfies Meta<typeof LiveReply>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Sent, and nothing back yet: "Working…" shows until the reply ends. */
export const Working: Story = {
  async play({ canvas }) {
    await expect(canvas.getByRole("status")).toHaveTextContent("Working…");
  },
};

/** The agent looking up the game, then the rules. */
export const LookingUp: Story = {
  args: {
    reply: {
      ...EMPTY_REPLY,
      lookups: [
        { name: "find_games", args: { query: "catan" } },
        { name: "search_rules", args: { game_id: 1, query: "rolling a 7 robber" } },
      ],
    },
  },
  async play({ canvas }) {
    await expect(canvas.getByText('Searching the rules for "rolling a 7 robber"')).toBeVisible();
  },
};

/** The answer being written, in place of the lookups, its citation already a link. */
export const Writing: Story = {
  args: {
    reply: {
      ...EMPTY_REPLY,
      lookups: LookingUp.args!.reply!.lookups,
      citations: answer.citations,
      text: answer.text,
    },
  },
  async play({ canvas }) {
    await expect(canvas.getByRole("link", { name: "[Catan p. 8]" })).toBeVisible();
    await expect(canvas.queryByRole("list", { name: "Lookups" })).not.toBeInTheDocument();
    await expect(canvas.getByRole("status")).toHaveTextContent("Working…");
  },
};

/** A recommendation being written: why each game was picked, its cards held back until it's done. */
export const WritingRecommendation: Story = {
  args: {
    reply: {
      ...EMPTY_REPLY,
      text: recommendation.text,
      recommendations: recommendation.recommendations ?? null,
    },
  },
  async play({ canvas }) {
    await expect(canvas.getByText(/Azul plays/)).toBeVisible();
    await expect(canvas.queryByRole("list", { name: "Recommended games" })).not.toBeInTheDocument();
  },
};

/** Cut off partway: what was written, and why it stopped. */
export const CutOff: Story = {
  args: {
    reply: { ...EMPTY_REPLY, text: "When a 7 is rolled,", status: "failed", error: CUT_OFF_ERROR },
  },
  async play({ canvas }) {
    await expect(canvas.getByRole("alert")).toHaveTextContent(CUT_OFF_ERROR);
  },
};
