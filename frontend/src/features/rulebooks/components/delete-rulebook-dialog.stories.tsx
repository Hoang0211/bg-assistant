import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { DeleteRulebookDialog } from "@/features/rulebooks/components/delete-rulebook-dialog";
import { rulebooks } from "@/mocks/fixtures";
import { rulebookHandlers } from "@/mocks/rulebooks";

const meta = {
  title: "Rulebooks/Components/DeleteRulebookDialog",
  component: DeleteRulebookDialog,
  args: { rulebook: rulebooks.find((rulebook) => rulebook.filename === "catan-rules.pdf")! },
} satisfies Meta<typeof DeleteRulebookDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The button, before it's pressed. */
export const Closed: Story = {};

/** The confirmation, saying what goes with the rulebook. */
export const Confirm: Story = {
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Delete catan-rules.pdf" }));
    // The dialog opens in a portal, outside the story's own element.
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await expect(dialog).toHaveTextContent("chats can't cite it any more");
  },
};

/** The delete has been sent and hasn't been answered: the button can't be pressed again. */
export const Deleting: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.delete.loading);
  },
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Delete catan-rules.pdf" }));
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await expect(await within(dialog).findByRole("button", { name: "Deleting…" })).toBeDisabled();
  },
};

/** The delete failed: the dialog stays open with the reason. */
export const Failed: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.delete.unreachable);
  },
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Delete catan-rules.pdf" }));
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Can't reach the backend",
    );
  },
};
