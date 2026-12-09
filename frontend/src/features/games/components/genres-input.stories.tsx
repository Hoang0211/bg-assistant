import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState, type ComponentProps } from "react";
import { expect } from "storybook/test";
import { GenresInput } from "@/features/games/components/genres-input";

/** The input holding its own genres, as the form does. */
function Stateful({ value, ...props }: ComponentProps<typeof GenresInput>) {
  const [genres, setGenres] = useState(value);
  return <GenresInput {...props} value={genres} onChange={setGenres} />;
}

const meta = {
  title: "Games/Components/GenresInput",
  component: GenresInput,
  render: (args) => <Stateful {...args} />,
  args: {
    "aria-label": "Genres",
    value: [],
    onChange: () => {},
    suggestions: ["abstract", "cooperative", "family", "strategy", "trading"],
  },
} satisfies Meta<typeof GenresInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/** No genres yet; the field suggests the library's. */
export const Empty: Story = {};

/** A game's genres, each removable. */
export const WithGenres: Story = {
  args: { value: ["strategy", "trading"] },
};

/** A genre typed and added with Enter, stored lowercase. */
export const Adding: Story = {
  async play({ canvas, userEvent }) {
    await userEvent.type(canvas.getByRole("combobox", { name: "Genres" }), "Deck Building{Enter}");
    await expect(canvas.getByRole("list", { name: "Genres" })).toHaveTextContent("deck building");
  },
};
