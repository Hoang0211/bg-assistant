import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationRead } from "@/api/types";
import { conversationQuery, conversationsQuery } from "@/features/chat/api/queries";
import { DeleteConversationDialog } from "@/features/chat/components/delete-conversation-dialog";
import { createTestQueryClient } from "@/lib/query-client";
import { chatHandlers } from "@/mocks/chat";
import { conversationDetails, conversations } from "@/mocks/fixtures";
import { server } from "@/mocks/server";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const ROBBER = conversations[0];

/** Render the robber chat's Delete, with the list and the chat cached; returns the client. */
function renderDialog(current = false) {
  const client = createTestQueryClient();
  client.setQueryData(conversationsQuery().queryKey, conversations);
  client.setQueryData(conversationQuery(ROBBER.id).queryKey, conversationDetails[0]);
  render(
    <QueryClientProvider client={client}>
      <DeleteConversationDialog conversation={ROBBER} current={current} />
    </QueryClientProvider>,
  );
  return client;
}

async function confirmDelete() {
  fireEvent.click(screen.getByRole("button", { name: `Delete ${ROBBER.title}` }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  return dialog;
}

function listed(client: ReturnType<typeof createTestQueryClient>) {
  return client
    .getQueryData<ConversationRead[]>(conversationsQuery().queryKey)
    ?.map((conversation) => conversation.id);
}

beforeEach(() => {
  replace.mockReset();
});

describe("DeleteConversationDialog", () => {
  it("names the chat it deletes and what goes with it", async () => {
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: `Delete ${ROBBER.title}` }));

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      `“${ROBBER.title}” and its messages go with it.`,
    );
  });

  it("deletes the chat, taking it out of the list and the cache, and stays", async () => {
    const client = renderDialog();

    await confirmDelete();

    await waitFor(() => expect(listed(client)).toEqual([2, 1]));
    expect(client.getQueryData(conversationQuery(ROBBER.id).queryKey)).toBeUndefined();
    expect(replace).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("goes to a new chat when the chat deleted is the one on screen, leaving its data", async () => {
    const client = renderDialog(true);

    await confirmDelete();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(listed(client)).toEqual([2, 1]);
    // Its page is still mounted: removed now, its data would be fetched again before it goes.
    expect(client.getQueryData(conversationQuery(ROBBER.id).queryKey)).toBeDefined();
  });

  it("stays open with the reason when the delete fails", async () => {
    server.use(chatHandlers.delete.unreachable);
    const client = renderDialog();

    const dialog = await confirmDelete();

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Can't reach the backend");
    expect(listed(client)).toEqual([3, 2, 1]);
  });
});
