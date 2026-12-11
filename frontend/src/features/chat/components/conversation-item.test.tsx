import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConversationItem } from "@/features/chat/components/conversation-item";
import { createTestQueryClient } from "@/lib/query-client";
import { conversations } from "@/mocks/fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const ROBBER = conversations[0];

/** Render the robber chat's item, inside the list it belongs to; returns onOpen. */
function renderItem(current = false) {
  const onOpen = vi.fn();
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ul>
        <ConversationItem conversation={ROBBER} current={current} onOpen={onOpen} />
      </ul>
    </QueryClientProvider>,
  );
  return onOpen;
}

describe("ConversationItem", () => {
  it("links the chat's title to the chat, with the whole title on hover", () => {
    renderItem();

    const link = screen.getByRole("link", { name: ROBBER.title });
    expect(link).toHaveAttribute("href", "/chat/3");
    expect(link).toHaveAttribute("title", ROBBER.title);
  });

  it.each([
    [true, "page"],
    [false, null],
  ])("when current is %s, marks the link as the current page: %s", (current, mark) => {
    renderItem(current);

    expect(screen.getByRole("link", { name: ROBBER.title }).getAttribute("aria-current")).toBe(
      mark,
    );
  });

  it("tells the list when its chat is opened", () => {
    const onOpen = renderItem();

    fireEvent.click(screen.getByRole("link", { name: ROBBER.title }));

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("edits the title in the link's place on Rename, and puts the link back on Cancel", () => {
    renderItem();

    fireEvent.click(screen.getByRole("button", { name: `Rename ${ROBBER.title}` }));

    expect(screen.getByRole("textbox", { name: "Chat title" })).toHaveValue(ROBBER.title);
    expect(screen.queryByRole("link", { name: ROBBER.title })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("link", { name: ROBBER.title })).toBeInTheDocument();
  });

  it.each([
    [
      "saved",
      () => {
        fireEvent.change(screen.getByRole("textbox", { name: "Chat title" }), {
          target: { value: "Robber" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      },
    ],
    ["cancelled", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
    [
      "cancelled with Escape",
      () =>
        fireEvent.keyDown(screen.getByRole("textbox", { name: "Chat title" }), { key: "Escape" }),
    ],
  ])("gives focus back to Rename once the rename is %s", async (_, close) => {
    renderItem();
    const rename = screen.getByRole("button", { name: `Rename ${ROBBER.title}` });
    fireEvent.click(rename);
    expect(screen.getByRole("textbox", { name: "Chat title" })).toHaveFocus();

    close();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: `Rename ${ROBBER.title}` })).toHaveFocus(),
    );
  });

  it("offers Delete for the chat", () => {
    renderItem();

    expect(screen.getByRole("button", { name: `Delete ${ROBBER.title}` })).toBeInTheDocument();
  });
});
