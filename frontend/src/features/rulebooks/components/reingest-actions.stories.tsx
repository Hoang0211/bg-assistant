import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import type { RulebookRead } from "@/api/types";
import { ReingestActions } from "@/features/rulebooks/components/reingest-actions";
import { INDEX_ERROR, rulebooks } from "@/mocks/fixtures";
import { rulebookHandlers } from "@/mocks/rulebooks";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

const meta = {
  title: "Rulebooks/Components/ReingestActions",
  component: ReingestActions,
  args: { rulebook: fixture("azul-rules.pdf") },
} satisfies Meta<typeof ReingestActions>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An incomplete rulebook: Retry, which reads only its unread pages, or Parse again. */
export const Incomplete: Story = {};

/** Indexing failed: Retry, which indexes its text again with no model call, or Parse again. */
export const Failed: Story = {
  args: { rulebook: { ...fixture("catan-rules.pdf"), status: "failed", error: INDEX_ERROR } },
};

/** A ready rulebook: only Parse again. */
export const Ready: Story = { args: { rulebook: fixture("catan-rules.pdf") } };

/** Parse again pressed: the confirmation says it costs credit and replaces the text. */
export const ConfirmParseAgain: Story = {
  args: { rulebook: fixture("catan-rules.pdf") },
  async play({ canvas, userEvent, canvasElement }) {
    await userEvent.click(canvas.getByRole("button", { name: "Parse again" }));
    // The dialog opens in a portal, outside the story's root.
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByRole("alertdialog")).toHaveTextContent("can't be searched");
  },
};

/** The backend refused the retry: its reason under the buttons. */
export const RetryRefused: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.ingest.queued);
  },
  async play({ canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Retry: read 4 pages" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent("already queued");
  },
};
