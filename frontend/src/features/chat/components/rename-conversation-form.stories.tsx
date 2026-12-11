import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { RenameConversationForm } from "@/features/chat/components/rename-conversation-form";
import { chatHandlers } from "@/mocks/chat";
import { conversations } from "@/mocks/fixtures";

const meta = {
  title: "Chat/Components/RenameConversationForm",
  component: RenameConversationForm,
  args: { conversation: conversations[0], onDone: fn() },
  // As wide as the sidebar it opens in.
  decorators: [
    (Story) => (
      <div className="w-60">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof RenameConversationForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Just opened: the title, ready to type over. */
export const Editing: Story = {
  async play({ canvas }) {
    await expect(canvas.getByRole("textbox", { name: "Chat title" })).toHaveFocus();
  },
};

/** A title too long to save: the reason, before anything is sent. */
export const TooLong: Story = {
  async play({ canvas, userEvent }) {
    const field = canvas.getByRole("textbox", { name: "Chat title" });
    await userEvent.clear(field);
    await userEvent.paste("x".repeat(201));
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Keep the title to 200 characters.",
    );
  },
};

/** The new title has been sent and hasn't been answered. */
export const Saving: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.rename.loading);
  },
  async play({ canvas, userEvent }) {
    await userEvent.type(canvas.getByRole("textbox", { name: "Chat title" }), "!");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("button", { name: "Saving…" })).toBeDisabled();
  },
};

/** The save failed: the form stays open with the reason. */
export const Failed: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.rename.unreachable);
  },
  async play({ canvas, userEvent }) {
    await userEvent.type(canvas.getByRole("textbox", { name: "Chat title" }), "!");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Can't reach the backend");
  },
};
