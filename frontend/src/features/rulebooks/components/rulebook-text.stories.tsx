import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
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
  args: { rulebook: fixture("catan-rules.pdf") },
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

/** Being ingested: the text can be read, not edited. */
export const Ingesting: Story = {
  args: { rulebook: { ...fixture("catan-rules.pdf"), status: "processing" } },
  async play({ canvas }) {
    await expect(await canvas.findByRole("textbox", { name: "Rulebook text" })).toHaveAttribute(
      "readonly",
    );
  },
};

/** The parse failed on page 3: the pages read, and a line for each page it never read. */
export const FailedParse: Story = {
  args: { rulebook: fixture("azul-rules.pdf") },
  async play({ canvas }) {
    await expect(await canvas.findByRole("textbox", { name: "Rulebook text" })).toBeVisible();
    await expect(canvas.getByText(/Not read yet: pages 3 to 8\./)).toBeVisible();
  },
};

/** Waiting to be parsed, so there's no text yet. */
export const NotParsed: Story = {
  args: { rulebook: fixture("azul-summary.pdf") },
  async play({ canvas }) {
    await expect(
      await canvas.findByText("The text shows here once every page is parsed."),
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
