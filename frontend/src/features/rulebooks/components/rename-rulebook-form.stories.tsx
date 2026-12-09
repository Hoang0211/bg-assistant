import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { RenameRulebookForm } from "@/features/rulebooks/components/rename-rulebook-form";
import { rulebooks } from "@/mocks/fixtures";
import { rulebookHandlers } from "@/mocks/rulebooks";

const meta = {
  title: "Rulebooks/Components/RenameRulebookForm",
  component: RenameRulebookForm,
  args: {
    rulebook: rulebooks.find((rulebook) => rulebook.filename === "catan-rules.pdf")!,
    onDone: fn(),
  },
} satisfies Meta<typeof RenameRulebookForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The current name, ready to change. */
export const Default: Story = {};

/** An empty name, caught before sending. */
export const EmptyName: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.clear(canvas.getByRole("textbox", { name: "Rulebook name" }));
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Enter a name.");
  },
};

/** The save has been sent and hasn't been answered: Save can't be pressed again. */
export const Saving: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.update.loading);
  },
  async play({ canvas, userEvent }) {
    await userEvent.type(canvas.getByRole("textbox", { name: "Rulebook name" }), "x");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("button", { name: "Saving…" })).toBeDisabled();
  },
};

/** The backend refused the name: its message goes under the field. */
export const Refused: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.update.invalid);
  },
  async play({ canvas, userEvent }) {
    await userEvent.type(canvas.getByRole("textbox", { name: "Rulebook name" }), "x");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "String should have at most 255 characters",
    );
  },
};

/** The save failed on the way: the form stays open with the reason. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.update.unreachable);
  },
  async play({ canvas, userEvent }) {
    await userEvent.type(canvas.getByRole("textbox", { name: "Rulebook name" }), "x");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Can't reach the backend");
  },
};
