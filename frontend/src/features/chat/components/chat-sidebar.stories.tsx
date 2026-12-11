import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor, within } from "storybook/test";
import { ChatSidebar } from "@/features/chat/components/chat-sidebar";
import { chatHandlers } from "@/mocks/chat";
import { conversations } from "@/mocks/fixtures";

const meta = {
  title: "Chat/Components/ChatSidebar",
  component: ChatSidebar,
  parameters: { nextjs: { navigation: { pathname: "/chat/3" } } },
  decorators: [
    (Story) => (
      <div className="h-96">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ChatSidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The chats, with the one open marked. */
export const Chats: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole("link", { name: conversations[0].title })).toHaveAttribute(
      "aria-current",
      "page",
    );
  },
};

export const Loading: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.list.loading);
  },
};

/** No chats yet: only New chat. */
export const Empty: Story = {
  parameters: { nextjs: { navigation: { pathname: "/" } } },
  beforeEach({ msw }) {
    msw.use(chatHandlers.list.empty);
  },
  async play({ canvas }) {
    await expect(await canvas.findByText("No chats yet.")).toBeVisible();
  },
};

export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.list.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Couldn't load your chats");
  },
};

/** A narrow screen: only Chats and New chat, the chats behind Chats. */
export const Narrow: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  async play({ canvas }) {
    await expect(canvas.getByRole("button", { name: "Chats" })).toBeVisible();
    await expect(await canvas.findByRole("list", { hidden: true })).not.toBeVisible();
  },
};

/** A narrow screen with Chats pressed: the chats over the whole screen. */
export const NarrowOpen: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Chats" }));
    // The panel opens in a portal, outside the story's own element.
    const panel = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Chats",
    });
    const chat = await within(panel).findByRole("link", { name: conversations[0].title });
    // It fades and slides in: wait for it to settle, then check it fills the screen's width.
    await waitFor(() => expect(chat).toBeVisible());
    await waitFor(() => expect(panel.getBoundingClientRect().left).toBe(0));
    await expect(panel.getBoundingClientRect().width).toBe(window.innerWidth);
  },
};

/**
 * A narrow screen with a chat renamed in the panel, its title kept: focus goes back to its
 * Rename, not to the panel, which takes focus when it finds it lost.
 */
export const NarrowRenamed: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  async play({ canvas, canvasElement, userEvent }) {
    await userEvent.click(canvas.getByRole("button", { name: "Chats" }));
    const panel = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Chats",
    });
    await waitFor(() =>
      expect(within(panel).getByRole("link", { name: conversations[0].title })).toBeVisible(),
    );
    const rename = within(panel).getByRole("button", { name: `Rename ${conversations[0].title}` });

    await userEvent.click(rename);
    await userEvent.keyboard("{Enter}");

    // Past the next frame, when the panel would take focus back.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(
      within(panel).getByRole("button", { name: `Rename ${conversations[0].title}` }),
    ).toHaveFocus();
  },
};
