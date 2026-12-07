// @vitest-environment node
// Plain Node: jsdom's FormData can't hold Node's File, which an upload test sends.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { api, API_URL, ApiError, unwrap } from "@/api/client";
import { replies } from "@/mocks/fixtures";
import { handlers } from "@/mocks/handlers";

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
});

describe("games", () => {
  it("answer a game from the fixtures, and 404 for any other", async () => {
    const game = (id: number) =>
      unwrap(api.GET("/api/games/{game_id}", { params: { path: { game_id: id } } }));

    expect(await game(3)).toMatchObject({ id: 3, name: "Azul" });
    await expect(game(99)).rejects.toMatchObject({
      status: 404,
      message: "game 99 does not exist",
    });
  });

  it("answer a created game with what was sent", async () => {
    const created = await unwrap(
      api.POST("/api/games", { body: { name: "Root", is_expansion: false, genres: ["war"] } }),
    );

    expect(created).toMatchObject({ id: 100, name: "Root", genres: ["war"] });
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
  it("list only the game's rulebooks", async () => {
    const forGame = await unwrap(
      api.GET("/api/games/{game_id}/rulebooks", { params: { path: { game_id: 1 } } }),
    );

    expect(forGame.map((rulebook) => rulebook.filename)).toEqual([
      "catan-rules.pdf",
      "catan-almanac.pdf",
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
});

describe("chat", () => {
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

  it("answer 404 before streaming to a conversation not in the fixtures", async () => {
    const sent = api.POST("/api/chat/{conversation_id}/messages", {
      params: { path: { conversation_id: 99 } },
      body: { text: "Hi" },
      parseAs: "text",
    });

    await expect(unwrap(sent)).rejects.toBeInstanceOf(ApiError);
  });
});
