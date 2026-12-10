import { afterEach, describe, expect, it } from "vitest";
import { CHAT_KEY, conversationQuery, conversationsQuery } from "@/features/chat/api/queries";
import { createTestQueryClient } from "@/lib/query-client";
import { conversationDetails, conversations } from "@/mocks/fixtures";
import { server } from "@/mocks/server";

/** The URL of each request the backend gets while `run` runs. */
async function requestsDuring(run: () => Promise<unknown>) {
  const urls: URL[] = [];
  server.events.on("request:start", ({ request }) => {
    urls.push(new URL(request.url));
  });
  await run();
  return urls;
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe("conversationsQuery", () => {
  it("asks for the conversations", async () => {
    const client = createTestQueryClient();

    const [request] = await requestsDuring(async () => {
      expect(await client.fetchQuery(conversationsQuery())).toEqual(conversations);
    });

    expect(request.pathname).toBe("/api/chat");
  });
});

describe("conversationQuery", () => {
  it("asks for the conversation by its id", async () => {
    const client = createTestQueryClient();

    const [request] = await requestsDuring(async () => {
      expect((await client.fetchQuery(conversationQuery(3))).title).toBe(conversations[0].title);
    });

    expect(request.pathname).toBe("/api/chat/3");
  });
});

describe("CHAT_KEY", () => {
  it("marks every chat query out of date when invalidated", async () => {
    const client = createTestQueryClient();
    client.setQueryData(conversationsQuery().queryKey, conversations);
    client.setQueryData(conversationQuery(3).queryKey, conversationDetails[0]);

    await client.invalidateQueries({ queryKey: CHAT_KEY, refetchType: "none" });

    for (const { queryKey } of [conversationsQuery(), conversationQuery(3)]) {
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
    }
  });
});
