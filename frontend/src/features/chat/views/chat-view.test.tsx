import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationCreate, ConversationDetail, MessageSend } from "@/api/types";
import { conversationQuery, conversationsQuery } from "@/features/chat/api/queries";
import { AnnounceProvider } from "@/features/chat/hooks/use-announce";
import { ChatView, NewChatView } from "@/features/chat/views/chat-view";
import { createTestQueryClient } from "@/lib/query-client";
import { chatHandlers } from "@/mocks/chat";
import { conversationDetails, conversations, whichGame } from "@/mocks/fixtures";
import { url } from "@/mocks/responses";
import { server } from "@/mocks/server";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

// The fixtures' chats: 3 has a rules answer and a web answer, 1 waits on `whichGame`.
const ROBBER = 3;
const WAITING = 1;

// An answer with no search of its own, citing a page chat 3's first answer found.
const FOLLOW_UP = "The player who rolled the 7 moves it [Catan p. 8].";

function hrefsOf(name: string) {
  return screen.getAllByRole("link", { name }).map((link) => link.getAttribute("href"));
}

function renderView(view: React.ReactNode) {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <AnnounceProvider>{view}</AnnounceProvider>
    </QueryClientProvider>,
  );
  return client;
}

/** What screen readers were last told about the chat's replies. */
function announced() {
  return screen.getAllByRole("status").find((status) => status.matches(".sr-only"))?.textContent;
}

/** Cache the chat list, as the sidebar would, and say whether it's been marked out of date. */
function watchList(client: ReturnType<typeof createTestQueryClient>) {
  client.setQueryData(conversationsQuery().queryKey, conversations);
  return () => client.getQueryState(conversationsQuery().queryKey)?.isInvalidated;
}

/** The body of each request to `path` with this method, as the backend gets them. */
function bodiesTo<Body>(method: string, path: string) {
  const bodies: Body[] = [];
  server.events.on("request:start", ({ request }) => {
    if (request.method === method && new URL(request.url).pathname === `/api${path}`) {
      void request
        .clone()
        .json()
        .then((body: Body) => bodies.push(body));
    }
  });
  return bodies;
}

/** How many times the chat has been asked for. */
function loadsOf(conversationId: number) {
  const loads = { count: 0 };
  server.events.on("request:start", ({ request }) => {
    if (
      request.method === "GET" &&
      new URL(request.url).pathname === `/api/chat/${conversationId}`
    ) {
      loads.count += 1;
    }
  });
  return loads;
}

function send(text: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

async function gameSelect() {
  const select = await screen.findByRole("combobox", { name: "Game" });
  await within(select).findByRole("option", { name: "Catan" });
  return select;
}

// jsdom has no matchMedia: the main pointer is a mouse unless a test makes it a touch screen.
let pointer: "fine" | "coarse" = "fine";
vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === `(pointer: ${pointer})` }));

beforeEach(() => {
  pointer = "fine";
  replace.mockReset();
});

afterEach(() => {
  server.events.removeAllListeners();
});

describe("NewChatView", () => {
  it("starts the chat with its first message and game, locked, then opens it once the reply ends", async () => {
    server.use(chatHandlers.send.clarification);
    const created = bodiesTo<ConversationCreate>("POST", "/chat");
    const sent = bodiesTo<MessageSend>("POST", "/chat/100/messages");
    renderView(<NewChatView />);

    fireEvent.change(await gameSelect(), { target: { value: "1" } });
    send("How do I set up?");

    expect(await screen.findByText("How do I set up?")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Game" })).toBeDisabled();
    expect(await screen.findByText(whichGame.question)).toBeInTheDocument();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/chat/100"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(created).toEqual([{ message: "How do I set up?", game_id: 1, expansion_ids: [] }]);
    expect(sent).toEqual([{ text: "How do I set up?" }]);
  });

  it("tells screen readers its first reply is done before opening the chat's page", async () => {
    server.use(chatHandlers.send.clarification);
    renderView(<NewChatView />);

    send("How do I set up?");

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/chat/100"));
    expect(announced()).toBe(`The assistant asked: ${whichGame.question}`);
  });

  it("is headed New chat, for screen readers", () => {
    renderView(<NewChatView />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("New chat");
  });

  it("has the chat list fetched again as soon as the chat is started, while its reply is written", async () => {
    server.use(chatHandlers.send.loading);
    const client = renderView(<NewChatView />);
    const listOutOfDate = watchList(client);

    send("How do I set up?");

    await waitFor(() => expect(listOutOfDate()).toBe(true));
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });

  it.each([
    ["stopped", chatHandlers.send.loading, "You stopped the reply, so it wasn't saved."],
    ["failed", chatHandlers.send.error, "Something went wrong. Try again."],
  ])(
    "says on the chat's own page, once, that its first reply %s",
    async (ended, sendHandler, note) => {
      const created = { ...conversationDetails[0], id: 100 };
      server.use(
        sendHandler,
        http.get(url("/chat/100"), () => HttpResponse.json<ConversationDetail>(created)),
      );
      renderView(<NewChatView />);

      send("How do I set up?");
      if (ended === "stopped") {
        fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
      }
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/chat/100"));
      // The chat's page, which the new chat's view moves to.
      cleanup();
      renderView(<ChatView conversationId={100} />);

      expect(await screen.findByText(note)).toBeInTheDocument();
      cleanup();
      renderView(<ChatView conversationId={100} />);
      await gameSelect();
      expect(screen.queryByText(note)).not.toBeInTheDocument();
    },
  );

  it("opens the chat's page with its message box focused, since the one typed in is gone", async () => {
    const created = { ...conversationDetails[0], id: 100 };
    server.use(
      chatHandlers.send.clarification,
      http.get(url("/chat/100"), () => HttpResponse.json<ConversationDetail>(created)),
    );
    renderView(<NewChatView />);

    send("How do I set up?");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/chat/100"));
    cleanup();
    renderView(<ChatView conversationId={100} />);

    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveFocus();
  });

  it("puts the message back with the reason when the chat can't be started", async () => {
    server.use(chatHandlers.create.ruleViolation);
    renderView(<NewChatView />);

    send("How do I set up?");

    expect(await screen.findByRole("alert")).toHaveTextContent("game 99 does not exist");
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("How do I set up?");
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("ChatView", () => {
  it("shows the saved messages, with their citations and sources, and the chat's game locked", async () => {
    renderView(<ChatView conversationId={ROBBER} />);

    expect(await screen.findByRole("link", { name: "[Catan p. 8]" })).toHaveAttribute(
      "href",
      "/rulebooks/1?page=8",
    );
    expect(screen.getByRole("link", { name: "Catan FAQ" })).toBeInTheDocument();
    expect(await gameSelect()).toHaveValue("1");
    expect(screen.getByRole("combobox", { name: "Game" })).toBeDisabled();
  });

  it("is headed with the chat's title, for screen readers", async () => {
    renderView(<ChatView conversationId={ROBBER} />);

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "How does the robber work?",
    );
  });

  it("links a saved answer's citation to an earlier answer's excerpt", async () => {
    const detail = conversationDetails[0];
    server.use(
      http.get(url("/chat/:conversationId"), () =>
        HttpResponse.json<ConversationDetail>({
          ...detail,
          messages: [
            ...detail.messages,
            { role: "user", text: "Who moves it?", citations: [], web_sources: [] },
            { role: "assistant", text: FOLLOW_UP, citations: [], web_sources: [] },
          ],
        }),
      ),
    );
    renderView(<ChatView conversationId={ROBBER} />);

    await screen.findByText("Who moves it?");

    expect(hrefsOf("[Catan p. 8]")).toEqual(["/rulebooks/1?page=8", "/rulebooks/1?page=8"]);
  });

  it("links the reply's citations to the saved answers' excerpts while it's written", async () => {
    // A reply with no search of its own, still being written.
    server.use(
      http.post(
        url("/chat/:conversationId/messages"),
        () =>
          new HttpResponse(
            new ReadableStream({
              start(controller) {
                const event = { type: "token", text: FOLLOW_UP };
                controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
              },
            }),
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      ),
    );
    renderView(<ChatView conversationId={ROBBER} />);
    await gameSelect();

    send("Who moves it?");

    await screen.findByText(/The player who rolled/);
    expect(hrefsOf("[Catan p. 8]")).toEqual(["/rulebooks/1?page=8", "/rulebooks/1?page=8"]);
  });

  it("offers Stop in Send's place while a reply is written, then shows the chat saved", async () => {
    // A short reply: a question.
    server.use(chatHandlers.send.clarification);
    const loads = loadsOf(ROBBER);
    renderView(<ChatView conversationId={ROBBER} />);
    await gameSelect();

    send("And on a 2?");

    expect(await screen.findByText("And on a 2?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    // The mock saves nothing, so the chat fetched again no longer has the message.
    await waitFor(() => expect(screen.queryByText("And on a 2?")).not.toBeInTheDocument());
    expect(loads.count).toBe(2);
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("has the chat list fetched again once a reply ends, since the chat moves to the top", async () => {
    server.use(chatHandlers.send.loading);
    const client = renderView(<ChatView conversationId={ROBBER} />);
    const listOutOfDate = watchList(client);
    await gameSelect();

    send("And on a 2?");
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(listOutOfDate()).toBe(false);

    await waitFor(() => expect(listOutOfDate()).toBe(true));
  });

  it("stops the reply with Stop, then shows the chat saved and that the reply wasn't", async () => {
    server.use(chatHandlers.send.loading);
    const loads = loadsOf(ROBBER);
    renderView(<ChatView conversationId={ROBBER} />);
    await gameSelect();

    send("And on a 2?");
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));

    expect(
      await screen.findByText("You stopped the reply, so it wasn't saved."),
    ).toBeInTheDocument();
    expect(loads.count).toBe(2);
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("shows the messages it had when a message was sent until its reply ends", async () => {
    server.use(chatHandlers.send.loading);
    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <ChatView conversationId={ROBBER} />
      </QueryClientProvider>,
    );
    await gameSelect();
    send("And on a 2?");
    await screen.findByText("And on a 2?");
    // The chat fetched again while the reply is written, with the message, an answer and a game saved.
    const detail = conversationDetails[0];
    server.use(
      http.get(url("/chat/:conversationId"), () =>
        HttpResponse.json<ConversationDetail>({
          ...detail,
          game_id: 3,
          messages: [
            ...detail.messages,
            { role: "user", text: "And on a 2?", citations: [], web_sources: [] },
            { role: "assistant", text: "Nothing happens.", citations: [], web_sources: [] },
          ],
        }),
      ),
    );

    await client.refetchQueries({ queryKey: conversationQuery(ROBBER).queryKey });

    // The game it now has shows that the chat fetched again is on screen.
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Game" })).toHaveValue("3"));

    expect(screen.getAllByText("And on a 2?")).toHaveLength(1);
    expect(screen.queryByText("Nothing happens.")).not.toBeInTheDocument();
  });

  it("keeps a failed reply's error once the chat is fetched again", async () => {
    server.use(chatHandlers.send.error);
    renderView(<ChatView conversationId={ROBBER} />);
    await gameSelect();

    send("And on a 2?");

    expect(await screen.findByText("And on a 2?")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("And on a 2?")).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  });

  it("answers the waiting question with an option, keeping the question while it's answered", async () => {
    server.use(chatHandlers.send.loading);
    const sent = bodiesTo<MessageSend>("POST", `/chat/${WAITING}/messages`);
    renderView(<ChatView conversationId={WAITING} />);
    await gameSelect();

    fireEvent.click(await screen.findByRole("button", { name: "Azul" }));

    await waitFor(() => expect(sent).toEqual([{ text: "Azul" }]));
    expect(screen.getByText(whichGame.question)).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Quick answers" })).not.toBeInTheDocument();
  });

  it.each([
    ["with Send", "fine", ROBBER, true],
    ["with Send on a touch screen", "coarse", ROBBER, true],
    ["with an option", "fine", WAITING, true],
    // Focus would open the keyboard over the reply.
    ["with an option tapped on a touch screen", "coarse", WAITING, false],
  ] as const)(
    "after a message is sent %s, focus is in the message box: %s",
    async (_, primaryPointer, conversationId, focused) => {
      pointer = primaryPointer;
      server.use(chatHandlers.send.loading);
      const sent = bodiesTo<MessageSend>("POST", `/chat/${conversationId}/messages`);
      renderView(<ChatView conversationId={conversationId} />);
      await gameSelect();

      let button: HTMLElement;
      if (conversationId === WAITING) {
        button = await screen.findByRole("button", { name: "Azul" });
      } else {
        fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
          target: { value: "And on a 2?" },
        });
        button = screen.getByRole("button", { name: "Send" });
      }
      button.focus(); // as a click or a tap would
      fireEvent.click(button);

      await waitFor(() => expect(sent).toHaveLength(1));
      const box = screen.getByRole("textbox", { name: "Message" });
      if (focused) {
        expect(box).toHaveFocus();
      } else {
        expect(box).not.toHaveFocus();
      }
    },
  );

  it("leaves focus where it is when a saved chat is opened", async () => {
    renderView(<ChatView conversationId={ROBBER} />);
    await gameSelect();

    expect(screen.getByRole("textbox", { name: "Message" })).not.toHaveFocus();
  });

  it.each([
    ["an answer", chatHandlers.send.rulesAnswer, "The assistant replied."],
    ["a question", chatHandlers.send.clarification, `The assistant asked: ${whichGame.question}`],
    ["nothing for a failure, whose alert says it", chatHandlers.send.error, ""],
  ])("tells screen readers when a reply is done: %s", async (_, sendHandler, announcement) => {
    server.use(sendHandler);
    renderView(<ChatView conversationId={ROBBER} />);
    await gameSelect();

    send("And on a 2?");

    // The rules answer streams a token at a time.
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(), {
      timeout: 5000,
    });
    expect(announced()).toBe(announcement);
  });

  it("clears what screen readers were told as the next message is sent, so it's read again", async () => {
    server.use(chatHandlers.send.rulesAnswer);
    renderView(<ChatView conversationId={ROBBER} />);
    await gameSelect();
    send("And on a 2?");
    await waitFor(() => expect(announced()).toBe("The assistant replied."), { timeout: 5000 });

    server.use(chatHandlers.send.loading);
    send("And on a 3?");

    await screen.findByRole("button", { name: "Stop" });
    expect(announced()).toBe("");
  });

  it.each([
    ["ends on a message with no reply", true, chatHandlers.get.unanswered("And on a 2?"), ROBBER],
    ["waits on a question after the message", false, undefined, WAITING],
    ["ends on a reply", false, undefined, ROBBER],
  ])("when the chat %s, says no reply was saved: %s", async (_, shown, handler, id) => {
    if (handler) {
      server.use(handler);
    }
    renderView(<ChatView conversationId={id} />);

    await gameSelect();

    expect(screen.queryByText("No reply was saved for this message.") !== null).toBe(shown);
  });

  it.each([
    ["stopped", chatHandlers.send.loading, "You stopped the reply, so it wasn't saved."],
    ["failed", chatHandlers.send.error, "Something went wrong. Try again."],
  ])(
    "says only why, not also that no reply was saved, when it saw the reply end %s",
    async (ended, sendHandler, note) => {
      server.use(sendHandler);
      renderView(<ChatView conversationId={ROBBER} />);
      await gameSelect();

      server.use(chatHandlers.get.unanswered("And on a 2?"));
      send("And on a 2?");
      if (ended === "stopped") {
        fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
      }

      // Done once Send is back, the chat fetched again: a failed reply's error shows in the reply
      // until then.
      await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
      expect(screen.getByText(note)).toBeInTheDocument();
      expect(screen.getByText("And on a 2?")).toBeInTheDocument();
      expect(screen.queryByText("No reply was saved for this message.")).not.toBeInTheDocument();
    },
  );

  it("says a chat that doesn't exist may have been deleted", async () => {
    server.use(chatHandlers.get.notFound);
    renderView(<ChatView conversationId={99} />);

    expect(await screen.findByText("This chat doesn't exist")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start a new chat" })).toHaveAttribute("href", "/");
  });

  it("offers to try again when the chat couldn't load", async () => {
    server.use(chatHandlers.get.unreachable);
    renderView(<ChatView conversationId={ROBBER} />);

    expect(await screen.findByText("Couldn't load this chat")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
