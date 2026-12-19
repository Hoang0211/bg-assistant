import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor } from "storybook/test";
import { ChatView, NewChatView } from "@/features/chat/views/chat-view";
import { chatHandlers } from "@/mocks/chat";
import { savedReplies, whichGame } from "@/mocks/fixtures";

// Long enough for a scripted reply to finish and the chat to be fetched again, at Storybook's
// slower pace too (see `STREAM_STEP_MS`), since play checks also run when a story is opened.
const REPLY_DONE = { timeout: 10_000 };

const meta = {
  title: "Chat/Views/ChatView",
  component: ChatView,
  args: { conversationId: 3 },
  // The chat fills the window in the app; here, a window-sized box.
  decorators: [
    (Story) => (
      <div className="h-144">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ChatView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Sends `text` at once, pasted rather than typed, so the story gets straight to the reply. */
async function sendMessage(
  { canvas, userEvent }: Pick<Parameters<NonNullable<Story["play"]>>[0], "canvas" | "userEvent">,
  text: string,
) {
  await userEvent.click(await canvas.findByRole("textbox", { name: "Message" }));
  await userEvent.paste(text);
  await userEvent.keyboard("{Enter}");
}

/** A rules answer with its citation, then a web answer with its sources. */
export const RulesAndWebAnswers: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole("link", { name: "[Catan p. 8]" })).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Catan FAQ" })).toBeVisible();
  },
};

/**
 * Scrolled up in a chat taller than its window: a button to go back to the latest message, which
 * goes away once there.
 */
export const ScrolledUp: Story = {
  decorators: [
    (Story) => (
      <div className="h-72">
        <Story />
      </div>
    ),
  ],
  async play({ canvas, userEvent }) {
    await canvas.findByRole("link", { name: "[Catan p. 8]" });
    const messages = canvas.getByRole("region", { name: "Messages" });
    await expect(canvas.queryByRole("button", { name: "Scroll to the latest message" })).toBeNull();

    messages.scrollTop = 0;
    await userEvent.click(
      await canvas.findByRole("button", { name: "Scroll to the latest message" }),
    );

    await waitFor(() =>
      expect(canvas.queryByRole("button", { name: "Scroll to the latest message" })).toBeNull(),
    );
    await expect(messages.scrollTop + messages.clientHeight).toBeCloseTo(messages.scrollHeight, -1);
  },
};

/** A recommendation, with a card for each game. */
export const Recommendation: Story = {
  args: { conversationId: 2 },
  async play({ canvas }) {
    await expect(await canvas.findByRole("link", { name: "Azul" })).toBeVisible();
  },
};

/** Waiting on a question: its options to pick, and the game turned off until it's answered. */
export const WaitingOnQuestion: Story = {
  args: { conversationId: 1 },
  async play({ canvas }) {
    await expect(await canvas.findByRole("button", { name: "Catan" })).toBeEnabled();
    await expect(canvas.getByRole("combobox", { name: "Game" })).toBeDisabled();
  },
};

/** An option clicked: focus goes to the message box, so the next message can be typed at once. */
export const AnsweredWithAnOption: Story = {
  args: { conversationId: 1 },
  async play({ canvas, userEvent }) {
    await userEvent.click(await canvas.findByRole("button", { name: "Catan" }));

    await waitFor(() => expect(canvas.getByRole("textbox", { name: "Message" })).toHaveFocus());
    await waitFor(
      () => expect(canvas.getByRole("button", { name: "Send" })).toBeEnabled(),
      REPLY_DONE,
    );
  },
};

/**
 * A message sent: the lookups, then the answer written word by word, with its citation, kept once
 * the chat is fetched again.
 */
export const Streaming: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.get.savesReply("What happens on a 7?", savedReplies.rulesAnswer));
  },
  async play({ canvas, userEvent }) {
    await sendMessage({ canvas, userEvent }, "What happens on a 7?");
    await expect(await canvas.findByText('Looking up the game "catan"')).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Stop" })).toBeVisible();

    await waitFor(
      () => expect(canvas.getByRole("button", { name: "Send" })).toBeEnabled(),
      REPLY_DONE,
    );
    await expect(canvas.getByText("What happens on a 7?")).toBeVisible();
    await expect(canvas.getAllByRole("link", { name: "[Catan p. 8]" })).toHaveLength(2);
  },
};

/** A message sent and a recommendation written: why each game was picked, then the games' cards. */
export const StreamingRecommendation: Story = {
  beforeEach({ msw }) {
    msw.use(
      chatHandlers.send.recommendation,
      chatHandlers.get.savesReply("Something for two?", savedReplies.recommendation),
    );
  },
  async play({ canvas, userEvent }) {
    await sendMessage({ canvas, userEvent }, "Something for two?");
    await expect(
      await canvas.findByRole("list", { name: "Recommended games" }, REPLY_DONE),
    ).toBeVisible();

    await waitFor(
      () => expect(canvas.getByRole("button", { name: "Send" })).toBeEnabled(),
      REPLY_DONE,
    );
    await expect(canvas.getByText("Something for two?")).toBeVisible();
    await expect(canvas.getByRole("list", { name: "Recommended games" })).toBeVisible();
  },
};

/** A reply that stopped on a question: its options can be picked once it's done. */
export const StreamingQuestion: Story = {
  beforeEach({ msw }) {
    msw.use(
      chatHandlers.send.clarification,
      chatHandlers.get.savesReply("How do I set up?", [], whichGame),
    );
  },
  async play({ canvas, userEvent }) {
    await sendMessage({ canvas, userEvent }, "How do I set up?");
    await expect(await canvas.findByText(whichGame.question)).toBeVisible();

    await waitFor(
      () => expect(canvas.getByRole("button", { name: "Catan" })).toBeEnabled(),
      REPLY_DONE,
    );
    await expect(canvas.getByText("How do I set up?")).toBeVisible();
  },
};

/** A reply that failed before writing anything: the error stays once the chat is fetched again. */
export const FailedReply: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.send.error, chatHandlers.get.savesReply("What happens on a 7?"));
  },
  async play({ canvas, userEvent }) {
    await sendMessage({ canvas, userEvent }, "What happens on a 7?");

    await waitFor(
      () => expect(canvas.getByRole("button", { name: "Send" })).toBeEnabled(),
      REPLY_DONE,
    );
    await expect(canvas.getByText("What happens on a 7?")).toBeVisible();
    await expect(canvas.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  },
};

/**
 * A reply stopped while it's written: the chat fetched again, with the message the backend saved,
 * and a note that the reply wasn't.
 */
export const Stopped: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.get.savesReply("What happens on a 7?"));
  },
  async play({ canvas, userEvent }) {
    await sendMessage({ canvas, userEvent }, "What happens on a 7?");
    await canvas.findByText('Looking up the game "catan"');
    await userEvent.click(canvas.getByRole("button", { name: "Stop" }));

    await expect(
      await canvas.findByText("You stopped the reply, so it wasn't saved.", {}, REPLY_DONE),
    ).toBeVisible();
    await expect(canvas.getByText("What happens on a 7?")).toBeVisible();
    await expect(canvas.queryByText("No reply was saved for this message.")).toBeNull();
    await expect(canvas.getByRole("button", { name: "Send" })).toBeEnabled();
  },
};

/**
 * Opened again after a message's reply was stopped, failed or left behind, so the chat didn't see
 * it end: that no reply was saved.
 */
export const NoReplySaved: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.get.unanswered("What happens on a 7?"));
  },
  async play({ canvas }) {
    await expect(await canvas.findByText("No reply was saved for this message.")).toBeVisible();
  },
};

/** A reply whose stream was cut off during a lookup. */
export const CutOff: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.send.cutOff, chatHandlers.get.savesReply("What happens on a 7?"));
  },
  async play({ canvas, userEvent }) {
    await sendMessage({ canvas, userEvent }, "What happens on a 7?");

    await waitFor(
      () => expect(canvas.getByRole("button", { name: "Send" })).toBeEnabled(),
      REPLY_DONE,
    );
    await expect(canvas.getByText("What happens on a 7?")).toBeVisible();
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "The reply stopped before it finished.",
    );
  },
};

/** The chat being loaded. */
export const Loading: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.get.loading);
  },
  async play({ canvas }) {
    await expect(canvas.getByRole("status", { name: "Loading the chat" })).toBeInTheDocument();
  },
};

/** No chat with this id. */
export const NotFound: Story = {
  args: { conversationId: 99 },
  async play({ canvas }) {
    await expect(await canvas.findByText("This chat doesn't exist")).toBeVisible();
  },
};

/** The chat couldn't be loaded: the reason, and a way to try again. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(chatHandlers.get.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Couldn't load this chat");
    await expect(canvas.getByRole("button", { name: "Try again" })).toBeVisible();
  },
};

/** A new chat: the game to choose, and the box for the first message. */
export const NewChat: Story = {
  render: () => <NewChatView />,
  async play({ canvas }) {
    await expect(await canvas.findByRole("textbox", { name: "Message" })).toBeVisible();
  },
};

/** A new chat's first message sent: the chat is started, and the reply written with its citation. */
export const NewChatFirstMessage: Story = {
  render: () => <NewChatView />,
  async play({ canvas, userEvent }) {
    await sendMessage({ canvas, userEvent }, "What happens on a 7?");
    await expect(await canvas.findByText("What happens on a 7?")).toBeVisible();

    await expect(
      await canvas.findByRole("link", { name: "[Catan p. 8]" }, REPLY_DONE),
    ).toBeVisible();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};
