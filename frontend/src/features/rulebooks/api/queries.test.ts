import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { RulebookRead } from "@/api/types";
import {
  allRulebooksQuery,
  gameRulebooksQuery,
  replaceInRulebookLists,
  RULEBOOKS_KEY,
  rulebookMarkdownQuery,
  updateRulebookLists,
} from "@/features/rulebooks/api/queries";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";
import { url } from "@/mocks/responses";
import { server } from "@/mocks/server";

afterEach(() => {
  server.events.removeAllListeners();
});

describe("gameRulebooksQuery", () => {
  it("asks for the game's rulebooks", async () => {
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => {
      paths.push(new URL(request.url).pathname);
    });
    const client = createTestQueryClient();

    const rulebooks = await client.query(gameRulebooksQuery(1));

    expect(paths).toEqual(["/api/games/1/rulebooks"]);
    expect(rulebooks.map((rulebook) => rulebook.filename)).toEqual([
      "catan-almanac.pdf",
      "catan-rules.pdf",
    ]);
  });
});

describe("rulebookMarkdownQuery", () => {
  it("asks for the rulebook's Markdown", async () => {
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => {
      paths.push(new URL(request.url).pathname);
    });
    const client = createTestQueryClient();

    const { markdown } = await client.query(rulebookMarkdownQuery(1));

    expect(paths).toEqual(["/api/rulebooks/1/markdown"]);
    expect(markdown).toMatch(/^<!-- page 1 -->/);
  });

  it("is left alone when the lists change", async () => {
    const client = createTestQueryClient();
    client.setQueryData(rulebookMarkdownQuery(1).queryKey, { markdown: "text", unread_pages: [] });

    await updateRulebookLists(client, () => []);

    expect(client.getQueryData(rulebookMarkdownQuery(1).queryKey)).toEqual({
      markdown: "text",
      unread_pages: [],
    });
  });
});

describe("RULEBOOKS_KEY", () => {
  it("marks every rulebook query out of date when invalidated", async () => {
    const client = createTestQueryClient();
    client.setQueryData(gameRulebooksQuery(1).queryKey, []);
    client.setQueryData(gameRulebooksQuery(3).queryKey, []);
    client.setQueryData(rulebookMarkdownQuery(1).queryKey, { markdown: null, unread_pages: [] });

    await client.invalidateQueries({ queryKey: RULEBOOKS_KEY, refetchType: "none" });

    for (const gameId of [1, 3]) {
      expect(client.getQueryState(gameRulebooksQuery(gameId).queryKey)?.isInvalidated).toBe(true);
    }
    expect(client.getQueryState(rulebookMarkdownQuery(1).queryKey)?.isInvalidated).toBe(true);
  });
});

/**
 * A backend whose rulebooks a test changes as it goes, and a list on screen. Each list request
 * reads the backend when it reaches it. The first then answers only once `answer` is called, as a
 * request still on its way would; `firstRead` settles once it has read, since MSW reaches its
 * handler only after the request is sent, and a change made before then would be read too.
 */
function listOnScreen(initial: RulebookRead[]) {
  const client = createTestQueryClient();
  client.setQueryData(allRulebooksQuery().queryKey, initial);
  let backend = initial;
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let read!: () => void;
  const firstRead = new Promise<void>((resolve) => {
    read = resolve;
  });
  let requests = 0;
  server.use(
    http.get(url("/rulebooks"), async () => {
      const rulebooks = backend;
      requests += 1;
      if (requests === 1) {
        read();
        await answered;
      }
      return HttpResponse.json(rulebooks);
    }),
  );
  // Watched, as a page showing the list watches it.
  const observer = new QueryObserver(client, allRulebooksQuery());
  const unsubscribe = observer.subscribe(() => {});
  onTestFinished(unsubscribe);
  const setBackend = (rulebooks: RulebookRead[]) => {
    backend = rulebooks;
  };
  return { client, observer, setBackend, firstRead, answer };
}

/** The cached list once every list request has answered. */
async function settledList(client: QueryClient) {
  await vi.waitFor(() => expect(client.isFetching()).toBe(0));
  return client.getQueryData(allRulebooksQuery().queryKey);
}

describe("updateRulebookLists", () => {
  it("doesn't let a poll that read the list before the change undo it", async () => {
    const incomplete = rulebooks.find((rulebook) => rulebook.status === "incomplete")!;
    const queued = { ...incomplete, status: "uploaded" as const };
    const { client, observer, setBackend, firstRead, answer } = listOnScreen(rulebooks);
    void observer.refetch(); // a poll, reading "incomplete"
    await firstRead;

    setBackend(rulebooks.map((rulebook) => (rulebook.id === incomplete.id ? queued : rulebook)));
    replaceInRulebookLists(client, queued);
    answer();

    const listed = await settledList(client);
    expect(listed?.find((rulebook) => rulebook.id === incomplete.id)?.status).toBe("uploaded");
  });

  it("doesn't drop what a newer request brings, such as an upload, for the change", async () => {
    const [kept, deleted] = rulebooks;
    const uploaded = { ...kept, id: 99, filename: "uploaded.pdf", status: "uploaded" as const };
    const { client, observer, setBackend, firstRead, answer } = listOnScreen([kept, deleted]);
    setBackend([kept, deleted, uploaded]);
    void observer.refetch(); // the upload's refetch, reading the new rulebook
    await firstRead;

    setBackend([kept, uploaded]);
    updateRulebookLists(client, (list) => list.filter((rulebook) => rulebook.id !== deleted.id));
    answer();

    expect(await settledList(client)).toEqual([kept, uploaded]);
  });
});

describe("replaceInRulebookLists", () => {
  it("puts the rulebook in place of its old copy in every list that has it", async () => {
    const client = createTestQueryClient();
    const catan = rulebooks.filter((rulebook) => rulebook.game_id === 1);
    client.setQueryData(gameRulebooksQuery(1).queryKey, catan);
    client.setQueryData(allRulebooksQuery().queryKey, rulebooks);
    const renamed = { ...catan[1], filename: "renamed.pdf" };

    await replaceInRulebookLists(client, renamed);

    expect(client.getQueryData(gameRulebooksQuery(1).queryKey)).toEqual([catan[0], renamed]);
    expect(client.getQueryData(allRulebooksQuery().queryKey)).toEqual(
      rulebooks.map((rulebook) => (rulebook.id === renamed.id ? renamed : rulebook)),
    );
  });
});
