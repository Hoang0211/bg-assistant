import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { RulebookRead } from "@/api/types";
import { RulebookNotes } from "@/features/rulebooks/components/rulebook-notes";
import { rulebooks } from "@/mocks/fixtures";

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

/** Why a failed rulebook's ingest failed. */
export const Failed: Story = {};

/** The pages a ready rulebook kept no text on. */
export const EmptyPages: Story = { args: { rulebook: fixture("seafarers-rules.pdf") } };
