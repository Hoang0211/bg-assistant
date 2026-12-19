import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import type { RulebookRead } from "@/api/types";
import { RulebookItem } from "@/features/rulebooks/components/rulebook-item";
import { rulebooks } from "@/mocks/fixtures";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

const meta = {
  title: "Rulebooks/Components/RulebookItem",
  component: RulebookItem,
  args: { rulebook: fixture("catan-rules.pdf") },
  // An item is a list item, so it sits in a list.
  decorators: [
    (Story) => (
      <ul>
        <Story />
      </ul>
    ),
  ],
} satisfies Meta<typeof RulebookItem>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Parsed and searchable. */
export const Ready: Story = {};

/** Ready, though one page kept no text. */
export const EmptyPages: Story = { args: { rulebook: fixture("seafarers-rules.pdf") } };

/** Waiting for its turn to be parsed. */
export const Waiting: Story = { args: { rulebook: fixture("azul-summary.pdf") } };

/** Being parsed. */
export const Parsing: Story = { args: { rulebook: fixture("catan-almanac.pdf") } };

/** Pages left unread: why its parse stopped, and how many. */
export const Incomplete: Story = { args: { rulebook: fixture("azul-rules.pdf") } };

/** Rename pressed: the name becomes a field. */
export const Renaming: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Rename catan-rules.pdf" }));
    await expect(canvas.getByRole("textbox", { name: "Rulebook name" })).toHaveFocus();
  },
};

/** In the library's list: it names its game, and can move to another. */
export const InLibrary: Story = { args: { inLibrary: true } };

/** Move pressed in the library's list: the name becomes a choice of games. */
export const Moving: Story = {
  args: { inLibrary: true },
  async play({ canvas, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Move catan-rules.pdf" }));
    await expect(canvas.getByRole("combobox", { name: "Move catan-rules.pdf to" })).toHaveFocus();
  },
};
