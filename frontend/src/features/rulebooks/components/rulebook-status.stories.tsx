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

/** Pages left unread, so it isn't searched until they're read or typed in. */
export const Incomplete: Story = { args: { status: "incomplete" } };

/** Every page read, but indexing failed: Retry indexes it again, with no model call. */
export const Failed: Story = { args: { status: "failed" } };
