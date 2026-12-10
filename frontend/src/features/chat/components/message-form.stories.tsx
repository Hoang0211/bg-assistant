import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { MessageForm } from "@/features/chat/components/message-form";

const meta = {
  title: "Chat/Components/MessageForm",
  component: MessageForm,
  args: {
    replying: false,
    placeholder: "Ask a question",
    onSend: fn(() => Promise.resolve()),
    onStop: fn(),
  },
} satisfies Meta<typeof MessageForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Typed and sent with Enter. */
export const Sending: Story = {
  async play({ args, canvas, userEvent }) {
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Message" }),
      "What happens on a 7?{Enter}",
    );
    await expect(args.onSend).toHaveBeenCalledWith("What happens on a 7?");
  },
};

/** Sent empty: asked for a message instead. */
export const Empty: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Write a message first.");
  },
};

/** While a reply is written: the box can be typed in, and Stop takes Send's place. */
export const Replying: Story = {
  args: { replying: true },
  async play({ args, canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Stop" }));
    await expect(args.onStop).toHaveBeenCalledOnce();
  },
};
