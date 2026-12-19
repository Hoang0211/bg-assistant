import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { RulebookRead } from "@/api/types";
import { RulebookNotes } from "@/features/rulebooks/components/rulebook-notes";
import { INDEX_ERROR, rulebooks } from "@/mocks/fixtures";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

const meta = {
  title: "Rulebooks/Components/RulebookNotes",
  component: RulebookNotes,
  args: { rulebook: fixture("azul-rules.pdf") },
} satisfies Meta<typeof RulebookNotes>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Why an incomplete rulebook's parse stopped, and how many of its pages aren't read. */
export const Incomplete: Story = {};

/** Why a failed rulebook's indexing failed. */
export const Failed: Story = {
  args: { rulebook: { ...fixture("catan-rules.pdf"), status: "failed", error: INDEX_ERROR } },
};

/** The pages a ready rulebook kept no text on. */
export const EmptyPages: Story = { args: { rulebook: fixture("seafarers-rules.pdf") } };
