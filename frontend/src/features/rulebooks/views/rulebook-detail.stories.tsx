import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { RulebookDetail } from "@/features/rulebooks/views/rulebook-detail";
import { PDF_OPEN_TIMEOUT_MS } from "@/mocks/pdf";
import { rulebookHandlers } from "@/mocks/rulebooks";

const meta = {
  title: "Rulebooks/Views/RulebookDetail",
  component: RulebookDetail,
  args: { rulebookId: 1 },
} satisfies Meta<typeof RulebookDetail>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A ready rulebook, its PDF at the first page. */
export const Ready: Story = {
  async play({ canvas }) {
    await expect(
      await canvas.findByText("Page 1 of 16", {}, { timeout: PDF_OPEN_TIMEOUT_MS }),
    ).toBeVisible();
  },
};

/** Opened from a citation, at its page. */
export const AtPage: Story = {
  parameters: { nextjs: { navigation: { pathname: "/rulebooks/1", query: { page: "8" } } } },
  async play({ canvas }) {
    await expect(
      await canvas.findByText("Page 8 of 16", {}, { timeout: PDF_OPEN_TIMEOUT_MS }),
    ).toBeVisible();
  },
};

/** The Text tab: the rulebook's Markdown, to correct. */
export const TextTab: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.click(await canvas.findByRole("tab", { name: "Text" }));
    await expect(await canvas.findByRole("textbox", { name: "Rulebook text" })).toBeVisible();
  },
};

/** Rename pressed: the name's field opens under it. */
export const Renaming: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.click(await canvas.findByRole("button", { name: "Rename catan-rules.pdf" }));
    await expect(canvas.getByRole("textbox", { name: "Rulebook name" })).toHaveFocus();
  },
};

/** Move pressed: the choice of games opens under the name. */
export const Moving: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.click(await canvas.findByRole("button", { name: "Move catan-rules.pdf" }));
    await expect(canvas.getByRole("combobox", { name: "Move catan-rules.pdf to" })).toHaveFocus();
  },
};

/** An incomplete rulebook: why its parse stopped, how many pages aren't read, Retry and Parse again. */
export const Incomplete: Story = {
  args: { rulebookId: 4 },
  async play({ canvas }) {
    await expect(
      await canvas.findByRole("button", { name: "Retry: read 4 pages" }),
    ).toBeInTheDocument();
  },
};

/** Being parsed: no way to ingest it again until it's done. */
export const Parsing: Story = {
  args: { rulebookId: 2 },
  async play({ canvas }) {
    await expect(await canvas.findByText("Parsing")).toBeInTheDocument();
  },
};

/** No rulebook with this id. */
export const NotFound: Story = {
  args: { rulebookId: 99 },
  async play({ canvas }) {
    await expect(
      await canvas.findByText("This rulebook isn't in your library"),
    ).toBeInTheDocument();
  },
};

/** The rulebook is loading, for as long as the story stays open. */
export const Loading: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.listAll.loading);
  },
};

/** The backend can't be reached: the reason, and a way to try again. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.listAll.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  },
};
