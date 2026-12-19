// @vitest-environment node
// Plain Node: jsdom's FormData can't hold Node's File, which an upload test sends.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { api, API_URL, ApiError, unwrap } from "@/api/client";
import { chatHandlers, CREATED_ID } from "@/mocks/chat";
import {
  conversationDetails,
  replies,
  rulebookMarkdown,
  savedReplies,
  whichGame,
} from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";
import { handlers } from "@/mocks/handlers";
import { healthHandlers } from "@/mocks/health";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

// The schema `just gen-types` writes from the backend, so a new endpoint fails the first test.
const openapi = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "../../openapi.json"), "utf8"),
) as { paths: Record<string, Record<string, unknown>> };

describe("handlers", () => {
  it("answer every endpoint in the API schema, and no other", () => {
    const inSchema = Object.entries(openapi.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map(
        (method) => `${method.toUpperCase()} ${path.replace(/\{\w+\}/g, ":id")}`,
      ),
    );
    const mocked = handlers.map(
      ({ info }) =>
        `${String(info.method)} ${String(info.path).replace(API_URL, "").replace(/:\w+/g, ":id")}`,
    );

    expect(mocked.toSorted()).toEqual(inSchema.toSorted());
  });

  // Once an answer has started, the client's timeout no longer applies, so the loading state lasts.
  it.each(
    [
      healthHandlers.checking,
      ...[gameHandlers, rulebookHandlers, chatHandlers].flatMap((resource) =>
        Object.values(resource).flatMap((variants) =>
          "loading" in variants ? [variants.loading] : [],
        ),
      ),
    ].map((handler) => [handler.info.header, handler]),
  )("start answering but never finish in their loading variant: %s", async (_header, handler) => {
    server.use(handler);
    const method = String(handler.info.method);

    // fetch resolves as soon as the headers arrive; a variant that never answers would time out.
    const response = await fetch(String(handler.info.path).replace(/\/:\w+/g, "/1"), {
      method,
      body: method === "GET" ? undefined : "{}",
    });
    const finished = await Promise.race([
      response.text().then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 50)),
    ]);

    expect(response.status).toBe(200);
    expect(finished).toBe(false);
  });
});

describe("games", () => {
  it("list the games by name, as the backend does", async () => {
    const listed = await unwrap(api.GET("/api/games"));

    expect(listed.map((game) => game.name)).toEqual([
      "Azul",
      "Catan",
      "Catan: Seafarers",
      "Pandemic",
    ]);
  });

  it("list only the games whose name contains the search, in any case, as the backend does", async () => {
    const listed = await unwrap(api.GET("/api/games", { params: { query: { q: "CAT" } } }));

    expect(listed.map((game) => game.name)).toEqual(["Catan", "Catan: Seafarers"]);
  });

  it("answer a game from the fixtures, and 404 for any other", async () => {
    const game = (id: number) =>
      unwrap(api.GET("/api/games/{game_id}", { params: { path: { game_id: id } } }));

    expect(await game(3)).toMatchObject({ id: 3, name: "Azul" });
    await expect(game(99)).rejects.toMatchObject({
      status: 404,
      message: "game 99 does not exist",
    });
  });

  it("answer a created game with what was sent, and null for every field not sent", async () => {
    const created = await unwrap(
      api.POST("/api/games", { body: { name: "Root", is_expansion: false, genres: ["war"] } }),
    );

    expect(created).toEqual({
      id: 100,
      name: "Root",
      description: null,
      is_expansion: false,
      base_game_id: null,
      min_players: null,
      max_players: null,
      min_age: null,
      min_play_time_minutes: null,
      max_play_time_minutes: null,
      year: null,
      genres: ["war"],
      publisher: null,
      created_at: "2026-12-07T12:00:00Z",
      updated_at: "2026-12-07T12:00:00Z",
    });
  });

  it("answer an update with the fixture game changed", async () => {
    const updated = await unwrap(
      api.PATCH("/api/games/{game_id}", {
        params: { path: { game_id: 3 } },
        body: { name: "Azul: Summer Pavilion" },
      }),
    );

    expect(updated).toMatchObject({ id: 3, name: "Azul: Summer Pavilion", min_players: 2 });
  });
});

describe("rulebooks", () => {
  it("list all rulebooks by game name, then file name, as the backend does", async () => {
    const listed = await unwrap(api.GET("/api/rulebooks"));

    expect(listed.map((rulebook) => rulebook.filename)).toEqual([
      "azul-rules.pdf",
      "azul-summary.pdf",
      "catan-almanac.pdf",
      "catan-rules.pdf",
      "seafarers-rules.pdf",
    ]);
  });

  it("list only the game's rulebooks", async () => {
    const forGame = await unwrap(
      api.GET("/api/games/{game_id}/rulebooks", { params: { path: { game_id: 1 } } }),
    );

    expect(forGame.map((rulebook) => rulebook.filename)).toEqual([
      "catan-almanac.pdf",
      "catan-rules.pdf",
    ]);
  });

  it("answer an upload with a waiting rulebook named after the file", async () => {
    const form = new FormData();
    form.append("file", new File(["%PDF-1.4"], "root-rules.pdf", { type: "application/pdf" }));

    const added = await unwrap(
      api.POST("/api/games/{game_id}/rulebooks", {
        params: { path: { game_id: 4 } },
        // The schema types the upload as a string field; the form sends the real file instead.
        body: { file: "" },
        bodySerializer: () => form,
      }),
    );

    expect(added).toMatchObject({ game_name: "Pandemic", filename: "root-rules.pdf" });
    expect(added.status).toBe("uploaded");
  });

  it("answer a move with the new game's name", async () => {
    const moved = await unwrap(
      api.PATCH("/api/rulebooks/{rulebook_id}", {
        params: { path: { rulebook_id: 2 } },
        body: { game_id: 2 },
      }),
    );

    expect(moved).toMatchObject({ id: 2, game_id: 2, game_name: "Catan: Seafarers" });
  });

  it("serve a PDF with the rulebook's page count", async () => {
    const { data, response } = await api.GET("/api/rulebooks/{rulebook_id}/file", {
      params: { path: { rulebook_id: 1 } },
      parseAs: "text",
    });

    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(data).toMatch(/^%PDF-1\.4\n/);
    expect(data).toContain("/Count 16 >>");
  });

  function markdownOf(rulebookId: number) {
    return unwrap(
      api.GET("/api/rulebooks/{rulebook_id}/markdown", {
        params: { path: { rulebook_id: rulebookId } },
      }),
    );
  }

  it.each([
    [1, 16],
    [3, 8],
    // Incomplete: its unread pages have their lines, with nothing under them.
    [4, 8],
  ])(
    "answer rulebook %i's Markdown with a line for each of its %i pages, in order",
    async (rulebookId, pageCount) => {
      const { markdown } = await markdownOf(rulebookId);

      const pages = [...(markdown ?? "").matchAll(/^<!-- page (\d+) -->$/gm)].map((match) =>
        Number(match[1]),
      );
      expect(pages).toEqual(Array.from({ length: pageCount }, (_, index) => index + 1));
    },
  );

  it("answer an incomplete rulebook's unread pages, each with why it failed if it was tried", async () => {
    expect((await markdownOf(4)).unread_pages).toEqual([
      { page: 3, reason: "the reply was cut off at 4000 output tokens" },
      { page: 6, reason: null },
      { page: 7, reason: null },
      { page: 8, reason: null },
    ]);
  });

  it("answer no unread pages for a page marked blank", async () => {
    expect((await markdownOf(3)).unread_pages).toEqual([]);
  });

  it("answer null Markdown for a rulebook waiting to be parsed", async () => {
    expect(await markdownOf(2)).toEqual({ markdown: null, unread_pages: [] });
  });

  it("answer a Markdown save and an ingest with the rulebook queued again", async () => {
    const saved = await unwrap(
      api.PUT("/api/rulebooks/{rulebook_id}/markdown", {
        params: { path: { rulebook_id: 1 } },
        body: { markdown: rulebookMarkdown[1].replace("Rolling a 7", "Rolling a seven") },
      }),
    );
    const retried = await api.POST("/api/rulebooks/{rulebook_id}/ingest", {
      params: { path: { rulebook_id: 4 } },
      body: { reparse: false },
    });

    expect(saved).toMatchObject({ id: 1, status: "uploaded", unread_page_count: 0 });
    expect(retried.response.status).toBe(202);
    // Retry reads the unread pages it has.
    expect(retried.data).toMatchObject({
      id: 4,
      status: "uploaded",
      error: null,
      unread_page_count: 4,
    });
  });

  it("answer a Markdown save that leaves a page unread with the rulebook incomplete", async () => {
    const saved = await unwrap(
      api.PUT("/api/rulebooks/{rulebook_id}/markdown", {
        params: { path: { rulebook_id: 1 } },
        body: { markdown: rulebookMarkdown[1].replace("## Section 2\n\nThe rules on page 2.", "") },
      }),
    );

    expect(saved).toMatchObject({ id: 1, status: "incomplete", unread_page_count: 1 });
  });

  it("answer Parse again with every page unread", async () => {
    const reparsed = await unwrap(
      api.POST("/api/rulebooks/{rulebook_id}/ingest", {
        params: { path: { rulebook_id: 1 } },
        body: { reparse: true },
      }),
    );

    expect(reparsed).toMatchObject({ id: 1, status: "uploaded", unread_page_count: 16 });
  });

  function saveMarkdown(rulebookId: number, markdown: string) {
    return unwrap(
      api.PUT("/api/rulebooks/{rulebook_id}/markdown", {
        params: { path: { rulebook_id: rulebookId } },
        body: { markdown },
      }),
    );
  }

  it("refuse a Markdown save for a rulebook already queued, as the backend does", async () => {
    await expect(saveMarkdown(5, "<!-- page 1 -->\n<!-- page 2 -->\n")).rejects.toMatchObject({
      status: 422,
      message: "the rulebook is already queued or being ingested",
    });
  });

  it("refuse a Markdown save without a line of its own for each page, as the backend does", async () => {
    const missingPage = {
      status: 422,
      message:
        "the Markdown must keep one line for each page, from <!-- page 1 --> to " +
        "<!-- page 16 -->, in order",
    };
    // Page 2's line joined onto the end of page 1's last line.
    const joined = rulebookMarkdown[1].replace("\n\n<!-- page 2 -->", " <!-- page 2 -->");
    const followedByText = rulebookMarkdown[1].replace(
      "<!-- page 2 -->\n",
      "<!-- page 2 --> Roll.\n",
    );
    const indented = rulebookMarkdown[1].replace("<!-- page 2 -->", "  <!-- page 2 -->");
    const renumbered = rulebookMarkdown[1].replace("<!-- page 2 -->", "<!-- page 3 -->");
    // The backend's reader still starts a page at a marker with trailing whitespace, any line end.
    const extraPage = `${rulebookMarkdown[1]}\r\n<!-- page 17 -->\u00a0\r\n\r\nVariants.\r\n`;
    // Python's `splitlines()` also ends a line at a lone carriage return.
    const extraPageAfterCr = `${rulebookMarkdown[1]}Variants.\r<!-- page 17 -->\n`;

    await expect(saveMarkdown(1, "<!-- page 1 -->\n")).rejects.toMatchObject(missingPage);
    await expect(saveMarkdown(1, joined)).rejects.toMatchObject(missingPage);
    await expect(saveMarkdown(1, followedByText)).rejects.toMatchObject(missingPage);
    await expect(saveMarkdown(1, indented)).rejects.toMatchObject(missingPage);
    await expect(saveMarkdown(1, renumbered)).rejects.toMatchObject(missingPage);
    await expect(saveMarkdown(1, extraPage)).rejects.toMatchObject(missingPage);
    await expect(saveMarkdown(1, extraPageAfterCr)).rejects.toMatchObject(missingPage);
  });

  it("refuse an ingest for a rulebook already being ingested", async () => {
    await expect(
      unwrap(
        api.POST("/api/rulebooks/{rulebook_id}/ingest", {
          params: { path: { rulebook_id: 2 } },
          body: { reparse: true },
        }),
      ),
    ).rejects.toMatchObject({
      status: 422,
      message: "the rulebook is already queued or being ingested",
    });
  });
});

describe("chat", () => {
  it("list the conversations most recently used first, as the backend does", async () => {
    const listed = await unwrap(api.GET("/api/chat"));

    expect(listed.map((conversation) => conversation.updated_at)).toEqual([
      "2026-12-05T18:30:00Z",
      "2026-12-04T20:10:00Z",
      "2026-12-03T09:15:00Z",
    ]);
  });

  it.each([
    ["on one line", "  Can I trade\n\nwith   the bank? ", "Can I trade with the bank?"],
    [
      "cut at a word",
      "How many resource cards may I keep when another player rolls a seven during their turn?",
      "How many resource cards may I keep when another player…",
    ],
    [
      "cut without a trailing comma",
      "Can a road pass through another player's settlement, harbour or robber hex?",
      "Can a road pass through another player's settlement…",
    ],
  ])("title a new conversation with its first message %s", async (_case, message, title) => {
    const created = await unwrap(api.POST("/api/chat", { body: { message, expansion_ids: [] } }));

    expect(created.title).toBe(title);
  });

  it("stream a reply as server-sent events, with a ping comment to skip", async () => {
    const { data } = await api.POST("/api/chat/{conversation_id}/messages", {
      params: { path: { conversation_id: 3 } },
      body: { text: "How does the robber work?" },
      parseAs: "text",
    });

    const blocks = (data ?? "").split("\n\n").filter((block) => block !== "");
    expect(blocks).toContain(": ping");
    const events = blocks
      .filter((block) => block.startsWith("data: "))
      .map((block) => JSON.parse(block.slice("data: ".length)));
    expect(events).toEqual(replies.rulesAnswer);
  });

  it("save a sent message and its reply in the savesReply variant, from the second load on", async () => {
    server.use(
      chatHandlers.get.savesReply("What happens on a 7?", savedReplies.rulesAnswer, whichGame),
    );
    const load = () =>
      unwrap(api.GET("/api/chat/{conversation_id}", { params: { path: { conversation_id: 3 } } }));

    const first = await load();
    const second = await load();

    expect(first).toEqual(conversationDetails[0]);
    expect(second.messages.slice(first.messages.length)).toEqual([
      { role: "user", text: "What happens on a 7?", citations: [], web_sources: [] },
      ...savedReplies.rulesAnswer,
    ]);
    expect(second.question).toEqual(whichGame);
  });

  it("stream a reply to the conversation create.ok starts", async () => {
    const { id } = await unwrap(
      api.POST("/api/chat", { body: { message: "Hi", expansion_ids: [] } }),
    );
    const sent = await unwrap(
      api.POST("/api/chat/{conversation_id}/messages", {
        params: { path: { conversation_id: id } },
        body: { text: "Hi" },
        parseAs: "text",
      }),
    );

    expect(id).toBe(CREATED_ID);
    expect(sent).toContain('"type":"done"');
  });

  it("answer 404 before streaming to a conversation not in the fixtures", async () => {
    const sent = api.POST("/api/chat/{conversation_id}/messages", {
      params: { path: { conversation_id: 99 } },
      body: { text: "Hi" },
      parseAs: "text",
    });

    await expect(unwrap(sent)).rejects.toBeInstanceOf(ApiError);
  });
});
