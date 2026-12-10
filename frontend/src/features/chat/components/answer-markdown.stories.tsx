import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { AnswerMarkdown } from "@/features/chat/components/answer-markdown";
import { conversationDetails } from "@/mocks/fixtures";

const answer = conversationDetails[0].messages[1];

const meta = {
  title: "Chat/Components/AnswerMarkdown",
  component: AnswerMarkdown,
  args: { text: answer.text, citations: answer.citations },
} satisfies Meta<typeof AnswerMarkdown>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A citation an excerpt holds: a link to the rulebook's page. */
export const Citation: Story = {
  async play({ canvas }) {
    await expect(canvas.getByRole("link", { name: "[Catan p. 8]" })).toBeVisible();
  },
};

/** A citation no excerpt holds, such as a page the model got wrong: left as text. */
export const UnmatchedCitation: Story = {
  args: { text: "The robber starts on the desert [Catan p. 12].", citations: answer.citations },
  async play({ canvas }) {
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
  },
};

/** Lists, bold and a table, as a rulebook's table comes through. */
export const Formatting: Story = {
  args: {
    text:
      "Each player starts with **2 settlements** and:\n\n1. 2 roads\n2. a building costs card\n\n" +
      "| Players | Plants in the market |\n| --- | --- |\n| 2 | 4 |\n| 3 | 3 |",
    citations: [],
  },
  async play({ canvas }) {
    await expect(canvas.getByRole("table")).toBeVisible();
  },
};
