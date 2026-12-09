import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor } from "storybook/test";
import { healthQuery } from "@/features/health/api/queries";
import { HealthBanner } from "@/features/health/components/health-banner";
import { healthHandlers } from "@/mocks/health";

const BANNER = { name: "Connection problem" };

const meta = {
  title: "Health/Components/HealthBanner",
  component: HealthBanner,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof HealthBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The backend answers 503: it's up, but the database isn't. */
export const DatabaseDown: Story = {
  beforeEach({ msw }) {
    msw.use(healthHandlers.degraded);
  },
  // Wait for the banner, so the a11y check that runs after play sees it, not an empty canvas.
  async play({ canvas }) {
    await expect(await canvas.findByRole("alert", BANNER)).toHaveTextContent(
      "The backend can't reach the database",
    );
  },
};

/** The backend doesn't answer at all. */
export const BackendDown: Story = {
  beforeEach({ msw }) {
    msw.use(healthHandlers.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("alert", BANNER)).toHaveTextContent("isn't responding");
  },
};

/** Backend and database are up (the default handlers): the banner renders nothing. */
export const AllUp: Story = {
  async play({ canvas, loaded }) {
    // Look only once the check has answered: before that, an empty screen proves nothing.
    await waitFor(() =>
      expect(loaded.queryClient.getQueryState(healthQuery().queryKey)?.status).toBe("success"),
    );
    await expect(canvas.queryByRole("alert", BANNER)).not.toBeInTheDocument();
  },
};

/**
 * The first check has started but never finishes: the banner renders nothing rather than flash a
 * warning, for as long as the story stays open.
 */
export const Checking: Story = {
  beforeEach({ msw }) {
    msw.use(healthHandlers.checking);
  },
  async play({ canvas }) {
    await expect(canvas.queryByRole("alert", BANNER)).not.toBeInTheDocument();
  },
};
