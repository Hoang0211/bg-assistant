import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { DeleteGameDialog } from "@/features/games/components/delete-game-dialog";
import { games } from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";

const CATAN = games.find((game) => game.name === "Catan")!;

const meta = {
  title: "Games/Components/DeleteGameDialog",
  component: DeleteGameDialog,
  args: { game: CATAN, expansionCount: 1 },
} satisfies Meta<typeof DeleteGameDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The button, before it's pressed. */
export const Closed: Story = {};

/** The confirmation, saying what goes with the game and what stays. */
export const Confirm: Story = {
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Delete" }));
    // The dialog opens in a portal, outside the story's own element.
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await expect(await within(dialog).findByText(/Its 2 rulebooks/)).toBeInTheDocument();
  },
};

/** The delete has been sent and hasn't been answered: the button can't be pressed again. */
export const Deleting: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.delete.loading);
  },
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Delete" }));
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await expect(await within(dialog).findByRole("button", { name: "Deleting…" })).toBeDisabled();
  },
};

/** The delete failed: the dialog stays open with the reason. */
export const Failed: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.delete.unreachable);
  },
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Delete" }));
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Can't reach the backend",
    );
  },
};
