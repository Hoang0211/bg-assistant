import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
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

    const rulebooks = await client.fetchQuery(gameRulebooksQuery(1));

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

    const { markdown } = await client.fetchQuery(rulebookMarkdownQuery(1));

    expect(paths).toEqual(["/api/rulebooks/1/markdown"]);
    expect(markdown).toMatch(/^<!-- page 1 -->/);
  });

  it("is left alone when the lists change", async () => {
    const client = createTestQueryClient();
    client.setQueryData(rulebookMarkdownQuery(1).queryKey, { markdown: "text" });

    await updateRulebookLists(client, () => []);

    expect(client.getQueryData(rulebookMarkdownQuery(1).queryKey)).toEqual({ markdown: "text" });
  });
});

describe("RULEBOOKS_KEY", () => {
  it("marks every rulebook query out of date when invalidated", async () => {
    const client = createTestQueryClient();
    client.setQueryData(gameRulebooksQuery(1).queryKey, []);
    client.setQueryData(gameRulebooksQuery(3).queryKey, []);
    client.setQueryData(rulebookMarkdownQuery(1).queryKey, { markdown: null });

    await client.invalidateQueries({ queryKey: RULEBOOKS_KEY, refetchType: "none" });

    for (const gameId of [1, 3]) {
      expect(client.getQueryState(gameRulebooksQuery(gameId).queryKey)?.isInvalidated).toBe(true);
    }
    expect(client.getQueryState(rulebookMarkdownQuery(1).queryKey)?.isInvalidated).toBe(true);
  });
});

describe("updateRulebookLists", () => {
  it("drops a list request already on its way, so its older answer can't undo the change", async () => {
    const client = createTestQueryClient();
    client.setQueryData(allRulebooksQuery().queryKey, rulebooks);
    const failed = rulebooks.find((rulebook) => rulebook.status === "failed")!;
    const queued = { ...failed, status: "uploaded" as const };
    // A poll that read the lists before the change, and answers after it.
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.get(url("/rulebooks"), async () => {
        await answered;
        return HttpResponse.json(rulebooks);
      }),
    );
    const polled = client
      .fetchQuery({ ...allRulebooksQuery(), staleTime: 0 })
      .catch(() => undefined);

    await replaceInRulebookLists(client, queued);
    answer();
    await polled;

    const listed = client.getQueryData(allRulebooksQuery().queryKey);
    expect(listed?.find((rulebook) => rulebook.id === failed.id)?.status).toBe("uploaded");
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
