import { afterEach, describe, expect, it } from "vitest";
import { gameRulebooksQuery, RULEBOOKS_KEY } from "@/features/rulebooks/api/queries";
import { createTestQueryClient } from "@/lib/query-client";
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

describe("RULEBOOKS_KEY", () => {
  it("marks every rulebook query out of date when invalidated", async () => {
    const client = createTestQueryClient();
    client.setQueryData(gameRulebooksQuery(1).queryKey, []);
    client.setQueryData(gameRulebooksQuery(3).queryKey, []);

    await client.invalidateQueries({ queryKey: RULEBOOKS_KEY, refetchType: "none" });

    for (const gameId of [1, 3]) {
      expect(client.getQueryState(gameRulebooksQuery(gameId).queryKey)?.isInvalidated).toBe(true);
    }
  });
});
