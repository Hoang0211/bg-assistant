import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { usePathname } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { ChatSidebar } from "@/features/chat/components/chat-sidebar";
import { createTestQueryClient } from "@/lib/query-client";
import { chatHandlers } from "@/mocks/chat";
import { conversations } from "@/mocks/fixtures";
import { server } from "@/mocks/server";

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(),
  useRouter: () => ({ replace: vi.fn() }),
}));

function renderAt(pathname: string) {
  vi.mocked(usePathname).mockReturnValue(pathname);
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ChatSidebar />
    </QueryClientProvider>,
  );
  return within(screen.getByRole("navigation", { name: "Chats" }));
}

/** The chats listed, each as its title and where it links. */
async function listedChats(nav: ReturnType<typeof renderAt>) {
  const list = await nav.findByRole("list");
  return within(list)
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);
}

describe("ChatSidebar", () => {
  it("lists the chats, the most recently used first, each linking to it", async () => {
    const nav = renderAt("/");

    expect(await listedChats(nav)).toEqual(
      conversations.map((conversation) => [conversation.title, `/chat/${conversation.id}`]),
    );
  });

  it("links New chat to a new chat", () => {
    const nav = renderAt("/chat/3");

    expect(nav.getByRole("link", { name: "New chat" })).toHaveAttribute("href", "/");
  });

  it.each([
    ["/chat/2", ["A game for two under an hour"]],
    ["/", []],
    ["/chat/20", []],
  ])("on %s marks the chat open as the current page", async (pathname, current) => {
    const nav = renderAt(pathname);

    await nav.findByRole("list");
    const marked = nav
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page")
      .map((link) => link.textContent);
    expect(marked).toEqual(current);
  });

  it("shows it's loading until the chats come", async () => {
    server.use(chatHandlers.list.loading);
    const nav = renderAt("/");

    expect(nav.getByRole("status", { name: "Loading your chats" })).toBeInTheDocument();
  });

  it("says when there are no chats yet", async () => {
    server.use(chatHandlers.list.empty);
    const nav = renderAt("/");

    expect(await nav.findByText("No chats yet.")).toBeInTheDocument();
  });

  it("shows why the chats couldn't load, and loads them on Try again", async () => {
    server.use(chatHandlers.list.unreachable);
    const nav = renderAt("/");

    const alert = await nav.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load your chats");
    server.use(chatHandlers.list.ok);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await listedChats(nav)).toHaveLength(conversations.length);
  });

  it.each([conversations[1].title, "New chat"])(
    "opens the chats in a panel from Chats, closed again when %s is opened from it",
    async (name) => {
      renderAt("/");

      fireEvent.click(screen.getByRole("button", { name: "Chats" }));
      const panel = await screen.findByRole("dialog", { name: "Chats" });
      fireEvent.click(await within(panel).findByRole("link", { name }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    },
  );

  it("keeps the panel open when Escape cancels a rename in it", async () => {
    const { title } = conversations[1];
    renderAt("/");
    fireEvent.click(screen.getByRole("button", { name: "Chats" }));
    const panel = await screen.findByRole("dialog", { name: "Chats" });
    fireEvent.click(await within(panel).findByRole("button", { name: `Rename ${title}` }));

    fireEvent.keyDown(within(panel).getByRole("textbox", { name: "Chat title" }), {
      key: "Escape",
    });

    expect(await within(panel).findByRole("link", { name: title })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Chats" })).toBeInTheDocument();
  });
});
