import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { RulebookLibrary } from "@/features/rulebooks/views/rulebook-library";

const meta = {
  title: "Rulebooks/Views/RulebookLibrary",
  component: RulebookLibrary,
} satisfies Meta<typeof RulebookLibrary>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every rulebook, each with its game and status. */
export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole("list", { name: "Rulebooks" })).toBeInTheDocument();
  },
};

/** No rulebooks yet, pointing to the games. */
export const Empty: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.listAll.empty);
  },
  async play({ canvas }) {
    await expect(await canvas.findByText("No rulebooks yet")).toBeInTheDocument();
  },
};

/** The rulebooks are loading, for as long as the story stays open. */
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
