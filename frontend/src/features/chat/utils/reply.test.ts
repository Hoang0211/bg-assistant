import { describe, expect, it } from "vitest";
import type { ChatEvent, ChatQuestion, Citation, GameCard } from "@/api/types";
import {
  applyEvent,
  CUT_OFF_ERROR,
  EMPTY_REPLY,
  endReply,
  type Reply,
} from "@/features/chat/utils/reply";

function reply(fields: Partial<Reply>): Reply {
  return { ...EMPTY_REPLY, ...fields };
}

function citation(chunkId: number): Citation {
  return {
    chunk_id: chunkId,
    rulebook_id: 1,
    game_name: "Catan",
    section_path: "Setup",
    page_start: 2,
    page_end: 2,
  };
}

const azul = { id: 2, name: "Azul" } as GameCard;
const question: ChatQuestion = {
  type: "clarification",
  question: "Which game?",
  options: ["Catan", "Azul"],
  multiple: false,
};

describe("applyEvent", () => {
  it.each<[string, Partial<Reply>, ChatEvent, Partial<Reply>]>([
    [
      "adds a token to the text",
      { text: "When " },
      { type: "token", text: "a 7" },
      { text: "When a 7" },
    ],
    [
      "adds a lookup after the earlier ones",
      { lookups: [{ name: "find_games", args: { query: "catan" } }] },
      { type: "tool_call", name: "search_rules", args: { query: "robber" } },
      {
        lookups: [
          { name: "find_games", args: { query: "catan" } },
          { name: "search_rules", args: { query: "robber" } },
        ],
      },
    ],
    [
      "adds a search's excerpts after an earlier search's",
      { citations: [citation(1)] },
      { type: "citations", citations: [citation(2)] },
      { citations: [citation(1), citation(2)] },
    ],
    [
      "keeps a web answer's pages",
      {},
      { type: "web_sources", pages: [{ title: "FAQ", url: "https://example.com" }] },
      { webSources: [{ title: "FAQ", url: "https://example.com" }] },
    ],
    [
      "keeps the games found",
      {},
      { type: "recommendations", games: [azul], total: 3, relaxed: ["genres"] },
      { recommendations: { games: [azul], total: 3, relaxed: ["genres"] } },
    ],
    ["keeps the question it stopped on", {}, question, { question }],
    ["ends on done", {}, { type: "done" }, { status: "done" }],
    [
      "fails on an error, with its message",
      { text: "When a 7" },
      { type: "error", message: "Something went wrong. Try again." },
      { text: "When a 7", status: "failed", error: "Something went wrong. Try again." },
    ],
  ])("%s", (_, before, event, expected) => {
    expect(applyEvent(reply(before), event)).toEqual(reply(expected));
  });

  it("leaves the reply as it is on the route", () => {
    const before = reply({ text: "Hi" });

    expect(applyEvent(before, { type: "route", route: "rules_question" })).toBe(before);
  });
});

describe("endReply", () => {
  it.each<[string, Partial<Reply>, Partial<Reply>]>([
    [
      "fails a reply still streaming as cut off",
      { text: "When" },
      { text: "When", status: "failed", error: CUT_OFF_ERROR },
    ],
    ["keeps a finished reply", { status: "done" }, { status: "done" }],
    [
      "keeps a failed reply's own error",
      { status: "failed", error: "Too long." },
      { status: "failed", error: "Too long." },
    ],
  ])("%s", (_, before, expected) => {
    expect(endReply(reply(before))).toEqual(reply(expected));
  });
});
