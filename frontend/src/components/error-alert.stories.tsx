import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { ApiError, NetworkError } from "@/api/client";
import { ErrorAlert } from "@/components/error-alert";

const meta = {
  title: "Shared/ErrorAlert",
  component: ErrorAlert,
  args: { title: "Couldn't load the games", onRetry: fn() },
} satisfies Meta<typeof ErrorAlert>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The backend answered with an error: its message is shown, with a way to try again. */
export const BackendError: Story = {
  args: { error: new ApiError(503, { detail: "the database is unreachable" }) },
  async play({ canvas, args, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetry).toHaveBeenCalledOnce();
  },
};

/** The request never reached the backend. */
export const Unreachable: Story = {
  args: { error: new NetworkError(new TypeError("Failed to fetch")) },
};

/** In a narrow space, such as the chat sidebar: the button goes under the message. */
export const Narrow: Story = {
  args: { title: "Couldn't load your chats", error: new NetworkError(new TypeError("")) },
  decorators: [
    (Story) => (
      <div className="w-60">
        <Story />
      </div>
    ),
  ],
  async play({ canvas }) {
    const message = canvas.getByText(/Can't reach the backend/).getBoundingClientRect();
    const button = canvas.getByRole("button", { name: "Try again" }).getBoundingClientRect();
    await expect(button.top).toBeGreaterThanOrEqual(message.bottom);
  },
};

/** Room to spare: the button sits beside the title. */
export const Wide: Story = {
  args: { error: new ApiError(503, { detail: "the database is unreachable" }) },
  async play({ canvas }) {
    const title = canvas.getByText("Couldn't load the games").getBoundingClientRect();
    const button = canvas.getByRole("button", { name: "Try again" }).getBoundingClientRect();
    await expect(button.top).toBeLessThan(title.bottom);
  },
};

/** Nothing to try again: no button. */
export const WithoutRetry: Story = {
  args: { error: new Error("boom"), onRetry: undefined },
};
