import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationRead } from "@/api/types";
import { conversationsQuery } from "@/features/chat/api/queries";
import { RenameConversationForm } from "@/features/chat/components/rename-conversation-form";
import { createTestQueryClient } from "@/lib/query-client";
import { chatHandlers } from "@/mocks/chat";
import { conversations } from "@/mocks/fixtures";
import { server } from "@/mocks/server";

const ROBBER = conversations[0];

/** Render the form for the robber chat, with the list cached; returns the client and onDone. */
function renderForm() {
  const client = createTestQueryClient();
  client.setQueryData(conversationsQuery().queryKey, conversations);
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <RenameConversationForm conversation={ROBBER} onDone={onDone} />
    </QueryClientProvider>,
  );
  return { client, onDone };
}

function field() {
  return screen.getByRole("textbox", { name: "Chat title" });
}

function rename(title: string) {
  fireEvent.change(field(), { target: { value: title } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

/** The PATCH requests sent from now on, each as its path and body. */
function sentPatches() {
  const patches: [string, unknown][] = [];
  server.events.on("request:start", async ({ request }) => {
    if (request.method === "PATCH") {
      patches.push([new URL(request.url).pathname, await request.clone().json()]);
    }
  });
  return patches;
}

/** Wait long enough for a request to have been sent, if one was going to be. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe("RenameConversationForm", () => {
  it("starts from the chat's title, focused for typing", () => {
    renderForm();

    expect(field()).toHaveValue(ROBBER.title);
    expect(field()).toHaveFocus();
  });

  it("saves the trimmed title, shows it in the list, in its place, and closes", async () => {
    const patches = sentPatches();
    const { client, onDone } = renderForm();

    rename("  Robber rules ");

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(patches).toEqual([["/api/chat/3", { title: "Robber rules" }]]);
    expect(
      client
        .getQueryData<ConversationRead[]>(conversationsQuery().queryKey)
        ?.map((conversation) => conversation.title),
    ).toEqual(["Robber rules", conversations[1].title, conversations[2].title]);
  });

  it("closes without saving when the title is unchanged once trimmed", async () => {
    const patches = sentPatches();
    const { onDone } = renderForm();

    rename(` ${ROBBER.title} `);
    await settle();

    expect(onDone).toHaveBeenCalledOnce();
    expect(patches).toEqual([]);
  });

  it.each([
    ["an empty title", "   ", "Enter a title."],
    ["a title over 200 characters", "x".repeat(201), "Keep the title to 200 characters."],
  ])("refuses %s before sending it", async (_, title, message) => {
    const patches = sentPatches();
    const { onDone } = renderForm();

    rename(title);

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(field()).toHaveAccessibleDescription(message);
    await settle();
    expect(patches).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("cancels with Escape", () => {
    const { onDone } = renderForm();

    fireEvent.keyDown(field(), { key: "Escape" });

    expect(onDone).toHaveBeenCalledOnce();
  });

  it("stays open with the reason when the save fails", async () => {
    server.use(chatHandlers.rename.unreachable);
    const { onDone } = renderForm();

    rename("Robber rules");

    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the backend");
    expect(field()).toHaveValue("Robber rules");
    expect(onDone).not.toHaveBeenCalled();
  });
});
