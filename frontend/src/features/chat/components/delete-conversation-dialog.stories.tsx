import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { DeleteConversationDialog } from "@/features/chat/components/delete-conversation-dialog";
import { chatHandlers } from "@/mocks/chat";
import { conversations } from "@/mocks/fixtures";

const ROBBER = conversations[0];

const meta = {
  title: "Chat/Components/DeleteConversationDialog",
  component: DeleteConversationDialog,
  args: { conversation: ROBBER, current: false },
} satisfies Meta<typeof DeleteConversationDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The button, before it's pressed. */
export const Closed: Story = {};

/** The confirmation, naming the chat. */
export const Confirm: Story = {
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: `Delete ${ROBBER.title}` }));
    // The dialog opens in a portal, outside the story's own element.
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await expect(dialog).toHaveTextContent("and its messages go with it");
  },
};

/** The delete has been sent and hasn't been answered: the button can't be pressed again. */
export const Deleting: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.delete.loading);
  },
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: `Delete ${ROBBER.title}` }));
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await expect(await within(dialog).findByRole("button", { name: "Deleting…" })).toBeDisabled();
  },
};

/** The delete failed: the dialog stays open with the reason. */
export const Failed: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.delete.unreachable);
  },
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: `Delete ${ROBBER.title}` }));
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Can't reach the backend",
    );
  },
};
