import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn } from "storybook/test";
import { PickedRulebooks } from "@/features/rulebooks/components/picked-rulebooks";

function pdf(name: string, type = "application/pdf") {
  return new File(["%PDF-1.7"], name, { type });
}

const meta = {
  title: "Rulebooks/Components/PickedRulebooks",
  component: PickedRulebooks,
  args: { files: [], onAdd: fn(), onRemove: fn() },
} satisfies Meta<typeof PickedRulebooks>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing picked yet. */
export const Empty: Story = {};

/** Two PDFs, and a file that can't be a rulebook, saying why. */
export const Picked: Story = {
  args: {
    files: [pdf("azul-rules.pdf"), pdf("azul-faq.pdf"), pdf("notes.txt", "text/plain")],
  },
};
