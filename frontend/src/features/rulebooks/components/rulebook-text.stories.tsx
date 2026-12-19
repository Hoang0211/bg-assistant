import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, within } from "storybook/test";
import type { RulebookRead } from "@/api/types";
import { RulebookText } from "@/features/rulebooks/components/rulebook-text";
import { rulebooks } from "@/mocks/fixtures";
import { rulebookHandlers } from "@/mocks/rulebooks";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

const meta = {
  title: "Rulebooks/Components/RulebookText",
  component: RulebookText,
  // Catan's rulebook: ready, 16 pages, with its text.
  args: { rulebook: fixture("catan-rules.pdf"), onOpenPage: fn() },
} satisfies Meta<typeof RulebookText>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The text to correct, with Save and Discard changes off until it's changed. */
export const Ready: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole("textbox", { name: "Rulebook text" })).toBeVisible();
  },
};

/** Text typed on a page's line: the save stops, and says which line. */
export const WrongPageLine: Story = {
  async play({ canvas, userEvent }) {
    const textarea = await canvas.findByRole("textbox", { name: "Rulebook text" });
    await userEvent.type(textarea, "Setup ", { initialSelectionStart: 0, initialSelectionEnd: 0 });
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "The <!-- page 1 --> line is missing",
    );
  },
};

/** The backend refused the save: its reason, and the edit kept. */
export const SaveRefused: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.updateMarkdown.queued);
  },
  async play({ canvas, userEvent }) {
    await userEvent.type(await canvas.findByRole("textbox", { name: "Rulebook text" }), " ");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("alert")).toBeVisible();
  },
};

/** A save that would leave page 1 empty: it asks first, since search stops until it's read. */
export const ConfirmLeaveEmpty: Story = {
  async play({ canvas, canvasElement, userEvent }) {
    const textarea = await canvas.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Rulebook text",
    });
    // Page 1's text, up to page 2's line, deleted.
    await userEvent.type(textarea, "{backspace}", {
      initialSelectionStart: textarea.value.indexOf("# Catan"),
      initialSelectionEnd: textarea.value.indexOf("<!-- page 2 -->"),
    });
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    // The dialog opens in a portal, outside the story's root.
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByRole("alertdialog")).toHaveTextContent("Leave page 1 empty?");
  },
};

/** Being ingested: the text can be read, not edited. */
export const Ingesting: Story = {
  args: { rulebook: { ...fixture("catan-rules.pdf"), status: "processing" } },
  async play({ canvas }) {
    await expect(await canvas.findByRole("textbox", { name: "Rulebook text" })).toHaveAttribute(
      "readonly",
    );
  },
};

/** Incomplete: its unread pages, each opening the PDF, with why the model's try at it failed. */
export const Incomplete: Story = {
  args: { rulebook: fixture("azul-rules.pdf") },
  async play({ canvas }) {
    await expect(await canvas.findByRole("textbox", { name: "Rulebook text" })).toBeVisible();
    await expect(canvas.getByText(/the last read failed: the reply was cut off/)).toBeVisible();
  },
};

/** Incomplete, after a save that typed in page 3: which pages are still to read. */
export const SavedWithPagesLeft: Story = {
  args: { rulebook: fixture("azul-rules.pdf") },
  async play({ canvas, userEvent }) {
    const textarea = await canvas.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Rulebook text",
    });
    const end = textarea.value.indexOf("<!-- page 3 -->") + "<!-- page 3 -->".length;
    await userEvent.type(textarea, "\n\nScoring.", {
      initialSelectionStart: end,
      initialSelectionEnd: end,
    });
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("status")).toHaveTextContent(
      "Saved. Pages 6 to 8 are still to read",
    );
  },
};

/** Waiting to be parsed, so there's no text yet. */
export const NotParsed: Story = {
  args: { rulebook: fixture("azul-summary.pdf") },
  async play({ canvas }) {
    await expect(
      await canvas.findByText("The text shows here once the rulebook is parsed."),
    ).toBeVisible();
  },
};

/** The text is loading, for as long as the story stays open. */
export const Loading: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.markdown.loading);
  },
};

/** The backend can't be reached: the reason, and a way to try again. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.markdown.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("button", { name: "Try again" })).toBeVisible();
  },
};
