import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { ComponentProps } from "react";
import { RulebookActions } from "@/features/rulebooks/components/rulebook-actions";
import { useRulebookEditing } from "@/features/rulebooks/hooks/use-rulebook-editing";
import { rulebooks } from "@/mocks/fixtures";

/** The actions, with the form they opened named in their place, as a list item or page shows it. */
function WithEditing(props: Omit<ComponentProps<typeof RulebookActions>, "editing">) {
  const editing = useRulebookEditing();
  return editing.form ? (
    <p className="text-sm">The {editing.form} form opens here.</p>
  ) : (
    <RulebookActions {...props} editing={editing} />
  );
}

const meta = {
  title: "Rulebooks/Components/RulebookActions",
  component: WithEditing,
  args: { rulebook: rulebooks.find((rulebook) => rulebook.filename === "catan-rules.pdf")! },
} satisfies Meta<typeof WithEditing>;

export default meta;
type Story = StoryObj<typeof meta>;

/** On a game's page: Rename and Delete. */
export const Default: Story = {};

/** In the library's list and on the rulebook's page: Move too. */
export const CanMove: Story = { args: { canMove: true } };
