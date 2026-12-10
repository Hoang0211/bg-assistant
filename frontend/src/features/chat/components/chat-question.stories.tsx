import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { ChatQuestion } from "@/features/chat/components/chat-question";

const meta = {
  title: "Chat/Components/ChatQuestion",
  component: ChatQuestion,
  args: {
    question: {
      type: "clarification",
      question: "Which game is this about?",
      options: ["Catan", "Azul", "Pandemic"],
      multiple: false,
    },
    disabled: false,
    onAnswer: fn(),
  },
} satisfies Meta<typeof ChatQuestion>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One answer to pick: an option sends itself. */
export const PickOne: Story = {
  async play({ args, canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Azul" }));
    await expect(args.onAnswer).toHaveBeenCalledWith("Azul");
  },
};

/** Several to pick, such as the expansions in play, sent together. */
export const PickSeveral: Story = {
  args: {
    question: {
      type: "clarification",
      question: "Which expansions are in play?",
      options: ["Seafarers", "Cities & Knights", "None"],
      multiple: true,
    },
  },
  async play({ args, canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Seafarers" }));
    await userEvent.click(canvas.getByRole("button", { name: "Cities & Knights" }));
    await userEvent.click(canvas.getByRole("button", { name: "Send answer" }));
    await expect(args.onAnswer).toHaveBeenCalledWith("Seafarers, Cities & Knights");
  },
};

/** Two of several picked, not sent yet: each picked one with a check, Send answer below. */
export const Picked: Story = {
  args: PickSeveral.args,
  async play({ canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Seafarers" }));
    await userEvent.click(canvas.getByRole("button", { name: "Cities & Knights" }));
    await expect(canvas.getByRole("button", { name: "Seafarers" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(canvas.getByRole("button", { name: "Send answer" })).toBeEnabled();
  },
};

/** Nothing to pick from: only the question, answered in the message box. */
export const NoOptions: Story = {
  args: {
    question: {
      type: "clarification",
      question: "Which game are you playing?",
      options: [],
      multiple: false,
    },
  },
  async play({ canvas }) {
    await expect(canvas.getByText("Which game are you playing?")).toBeVisible();
    await expect(canvas.queryByText("Or type your own answer.")).not.toBeInTheDocument();
  },
};

/** While a reply is written: shown, but not to be answered yet. */
export const Disabled: Story = {
  args: { disabled: true },
  async play({ canvas }) {
    await expect(canvas.getByRole("button", { name: "Catan" })).toBeDisabled();
  },
};
