import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { MoveRulebookForm } from "@/features/rulebooks/components/move-rulebook-form";
import { rulebooks } from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";
import { rulebookHandlers } from "@/mocks/rulebooks";

const meta = {
  title: "Rulebooks/Components/MoveRulebookForm",
  component: MoveRulebookForm,
  args: {
    rulebook: rulebooks.find((rulebook) => rulebook.filename === "catan-rules.pdf")!,
    onDone: fn(),
  },
} satisfies Meta<typeof MoveRulebookForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every other game to choose from. */
export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole("option", { name: "Azul" })).toBeInTheDocument();
  },
};

/** Move pressed with no game chosen, caught before sending. */
export const NoGameChosen: Story = {
  async play({ canvas, userEvent }) {
    await canvas.findByRole("option", { name: "Azul" });
    await userEvent.click(canvas.getByRole("button", { name: "Move" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Choose a game.");
  },
};

/** The move has been sent and hasn't been answered: Move can't be pressed again. */
export const MovingNow: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.update.loading);
  },
  async play({ canvas, userEvent }) {
    await canvas.findByRole("option", { name: "Azul" });
    await userEvent.selectOptions(
      canvas.getByRole("combobox", { name: "Move catan-rules.pdf to" }),
      "Azul",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Move" }));
    await expect(await canvas.findByRole("button", { name: "Moving…" })).toBeDisabled();
  },
};

/** The games are loading: nothing can be moved yet. */
export const LoadingGames: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.list.loading);
  },
};

/** The games couldn't be loaded, with the reason. */
export const GamesUnreachable: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.list.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Couldn't load your games.");
  },
};
