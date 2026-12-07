import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor } from "storybook/test";
import { HealthBanner } from "@/features/health/health-banner";
import { healthHandlers } from "@/mocks/handlers";

const BANNER = { name: "Connection problem" };

const meta = {
  title: "Features/HealthBanner",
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
};

/** The backend doesn't answer at all. */
export const BackendDown: Story = {
  beforeEach({ msw }) {
    msw.use(healthHandlers.unreachable);
  },
};

/** Backend and database are up (the default handlers): the banner renders nothing. */
export const AllUp: Story = {
  async play({ canvas, loaded }) {
    // Look only once the check has answered: before that, an empty screen proves nothing.
    await waitFor(() =>
      expect(loaded.queryClient.getQueryState(["health"])?.status).toBe("success"),
    );
    await expect(canvas.queryByRole("alert", BANNER)).not.toBeInTheDocument();
  },
};

/** The first check hasn't answered yet: the banner renders nothing rather than flash a warning. */
export const Checking: Story = {
  beforeEach({ msw }) {
    msw.use(healthHandlers.checking);
  },
  async play({ canvas }) {
    await expect(canvas.queryByRole("alert", BANNER)).not.toBeInTheDocument();
  },
};
