import { afterEach, describe, expect, it } from "vitest";
import { GAMES_KEY, gameQuery, gamesQuery } from "@/features/games/api/queries";
import { createTestQueryClient } from "@/lib/query-client";
import { games } from "@/mocks/fixtures";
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

describe("gamesQuery", () => {
  it("asks for every game, with no search sent, when the search is empty", async () => {
    const client = createTestQueryClient();

    const [request] = await requestsDuring(() => client.fetchQuery(gamesQuery()));

    expect(request.pathname).toBe("/api/games");
    expect(request.searchParams.has("q")).toBe(false);
  });

  it("asks for the games whose name contains the search", async () => {
    const client = createTestQueryClient();

    const [request] = await requestsDuring(async () => {
      const found = await client.fetchQuery(gamesQuery("sea"));
      expect(found.map((game) => game.name)).toEqual(["Catan: Seafarers"]);
    });

    expect(request.searchParams.get("q")).toBe("sea");
  });
});

describe("gameQuery", () => {
  it("asks for the game by its id", async () => {
    const client = createTestQueryClient();

    const [request] = await requestsDuring(async () => {
      expect((await client.fetchQuery(gameQuery(1))).name).toBe("Catan");
    });

    expect(request.pathname).toBe("/api/games/1");
  });
});

describe("GAMES_KEY", () => {
  it("marks every game query out of date when invalidated", async () => {
    const client = createTestQueryClient();
    client.setQueryData(gamesQuery().queryKey, games);
    client.setQueryData(gamesQuery("cat").queryKey, games.slice(1, 3));
    client.setQueryData(gameQuery(1).queryKey, games[1]);

    await client.invalidateQueries({ queryKey: GAMES_KEY, refetchType: "none" });

    for (const { queryKey } of [gamesQuery(), gamesQuery("cat"), gameQuery(1)]) {
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
    }
  });
});
