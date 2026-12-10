import type { ChatEvent, ChatQuestion, Citation, RecommendationResult, WebPage } from "@/api/types";

/** A lookup the rules agent made while writing the reply: a game by its name, or the rules. */
export interface Lookup {
  name: string;
  args: Record<string, unknown>;
}

/** A reply as its stream has built it so far. */
export interface Reply {
  text: string;
  lookups: Lookup[];
  /** The excerpts the reply's searches found, which its "[Catan p. 12]" point to. */
  citations: Citation[];
  webSources: WebPage[];
  recommendations: RecommendationResult | null;
  /** A question the reply stopped on; the next message answers it. */
  question: ChatQuestion | null;
  /** Stopped: the user stopped it, so the backend saved none of it. */
  status: "streaming" | "done" | "failed" | "stopped";
  /** Why it failed, for the user. */
  error: string | null;
}

export const EMPTY_REPLY: Reply = {
  text: "",
  lookups: [],
  citations: [],
  webSources: [],
  recommendations: null,
  question: null,
  status: "streaming",
  error: null,
};

export const CUT_OFF_ERROR = "The reply stopped before it finished. Try again.";

/**
 * The reply with one more of its stream's events. The route isn't shown: the lookups and the
 * reply's own text, cards or sources already show what it's doing.
 */
export function applyEvent(reply: Reply, event: ChatEvent): Reply {
  switch (event.type) {
    case "route":
      return reply;
    case "token":
      return { ...reply, text: reply.text + event.text };
    case "tool_call":
      return { ...reply, lookups: [...reply.lookups, { name: event.name, args: event.args }] };
    case "citations":
      return { ...reply, citations: [...reply.citations, ...event.citations] };
    case "web_sources":
      return { ...reply, webSources: event.pages };
    case "recommendations": {
      const { games, total, relaxed } = event;
      return { ...reply, recommendations: { games, total, relaxed } };
    }
    case "clarification":
      return { ...reply, question: event };
    case "done":
      return { ...reply, status: "done" };
    case "error":
      return { ...reply, status: "failed", error: event.message };
  }
}

/**
 * The reply once its stream has ended: one that got neither `done` nor `error` was cut off, such
 * as by a dropped connection.
 */
export function endReply(reply: Reply): Reply {
  return reply.status === "streaming"
    ? { ...reply, status: "failed", error: CUT_OFF_ERROR }
    : reply;
}
