import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { RulebookStatus } from "@/features/rulebooks/components/rulebook-status";

const meta = {
  title: "Rulebooks/Components/RulebookStatus",
  component: RulebookStatus,
} satisfies Meta<typeof RulebookStatus>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Uploaded, waiting for its turn to be parsed. */
export const Waiting: Story = { args: { status: "uploaded" } };

/** Being parsed and indexed. */
export const Parsing: Story = { args: { status: "processing" } };

/** Parsed and searchable. */
export const Ready: Story = { args: { status: "ready" } };

/** The ingest stopped; the old chunks, if any, are kept. */
export const Failed: Story = { args: { status: "failed" } };
