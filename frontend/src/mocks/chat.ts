import { delay, http, HttpResponse } from "msw";
import type {
  ChatEvent,
  ChatQuestion,
  ConversationCreate,
  ConversationDetail,
  ConversationRead,
  ConversationUpdate,
  HistoryMessage,
} from "@/api/types";
import { conversationDetails, conversations, replies } from "@/mocks/fixtures";
import { noContent, notFound, ruleViolation, staysLoading, url } from "@/mocks/responses";

const list = url("/chat");
const one = url("/chat/:conversationId");
const messages = url("/chat/:conversationId/messages");

// Under Vitest (stories' play checks included) every pause is short, so tests stay quick.
const TESTING = import.meta.env.MODE === "test";

/** The pause after each of a mock reply's events: slow enough in Storybook to watch it written. */
export const STREAM_STEP_MS = TESTING ? 20 : 80;

/** The longer pause after the route and each lookup, which take a while in the backend. */
const STEP_PAUSE_MS = TESTING ? 20 : 800;

function conversationNotFound(conversationId: unknown) {
  return notFound(`conversation ${conversationId} does not exist`);
}

/**
 * A reply streamed like the backend's: each event a `data:` line of JSON and a blank line. It also
 * sends the `: ping` comment the backend sends while a step runs long, which a client must skip.
 */
function stream(events: ChatEvent[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const [index, event] of events.entries()) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        if (index === 0) {
          controller.enqueue(encoder.encode(": ping\n\n"));
        }
        await delay(
          event.type === "route" || event.type === "tool_call" ? STEP_PAUSE_MS : STREAM_STEP_MS,
        );
      }
      controller.close();
    },
  });
  return new HttpResponse(body, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
}

/** The id `create.ok` answers with, which the `send` variants answer for as well. */
export const CREATED_ID = 100;

function replyWith(events: ChatEvent[]) {
  return http.post(messages, ({ params }) => {
    const conversationId = Number(params.conversationId);
    return conversationId === CREATED_ID ||
      conversations.some((conversation) => conversation.id === conversationId)
      ? stream(events)
      : conversationNotFound(params.conversationId);
  });
}

// The backend's `conversation_title_length`.
const TITLE_LENGTH = 60;

/** The backend's `conversation_title`: the message on one line, cut at a word, ending with "…". */
function conversationTitle(message: string) {
  const text = message.trim().split(/\s+/).join(" ");
  if (text.length <= TITLE_LENGTH) {
    return text;
  }
  let cut = text.slice(0, TITLE_LENGTH - 1);
  if (text[TITLE_LENGTH - 1] !== " " && cut.includes(" ")) {
    cut = cut.slice(0, cut.lastIndexOf(" "));
  }
  return cut.replace(/[ ,.;:]+$/, "") + "…";
}

/** Mock answers for `/api/chat`, by endpoint; `ok` answers from the fixtures. */
export const chatHandlers = {
  list: {
    ok: http.get(list, () => HttpResponse.json<ConversationRead[]>(conversations)),
    empty: http.get(list, () => HttpResponse.json<ConversationRead[]>([])),
    loading: http.get(list, staysLoading()),
    unreachable: http.get(list, () => HttpResponse.error()),
  },
  create: {
    /** Saves nothing: answers with a new conversation titled with the first message. */
    ok: http.post<never, ConversationCreate>(list, async ({ request }) => {
      const { message } = await request.json();
      return HttpResponse.json<ConversationRead>(
        { id: CREATED_ID, title: conversationTitle(message), updated_at: "2026-12-07T12:00:00Z" },
        { status: 201 },
      );
    }),
    ruleViolation: http.post(list, () => ruleViolation("game 99 does not exist")),
  },
  get: {
    ok: http.get(one, ({ params }) => {
      const detail = conversationDetails.find(
        (conversation) => conversation.id === Number(params.conversationId),
      );
      return detail
        ? HttpResponse.json<ConversationDetail>(detail)
        : conversationNotFound(params.conversationId);
    }),
    notFound: http.get(one, ({ params }) => conversationNotFound(params.conversationId)),
    loading: http.get(one, staysLoading()),
    unreachable: http.get(one, () => HttpResponse.error()),
    /**
     * The fixture chat ending on one more message, `sent`, whose reply was never saved: stopped,
     * failed or left behind before the chat was opened again.
     */
    unanswered: (sent: string) =>
      http.get(one, ({ params }) => {
        const detail = conversationDetails.find(
          (conversation) => conversation.id === Number(params.conversationId),
        );
        if (!detail) {
          return conversationNotFound(params.conversationId);
        }
        const message: HistoryMessage = {
          role: "user",
          text: sent,
          citations: [],
          web_sources: [],
        };
        return HttpResponse.json<ConversationDetail>({
          ...detail,
          messages: [...detail.messages, message],
        });
      }),
    /**
     * Answers like a backend that saves what's sent: the fixture chat on the first load, then, from
     * the next load on, with the message `sent`, its reply's `saved` messages (see `savedReplies`)
     * and the `question` it stopped on. Made in each story, so each starts from the first load.
     */
    savesReply: (
      sent: string,
      saved: HistoryMessage[] = [],
      question: ChatQuestion | null = null,
    ) => {
      let loads = 0;
      return http.get(one, ({ params }) => {
        const detail = conversationDetails.find(
          (conversation) => conversation.id === Number(params.conversationId),
        );
        if (!detail) {
          return conversationNotFound(params.conversationId);
        }
        loads += 1;
        const message: HistoryMessage = {
          role: "user",
          text: sent,
          citations: [],
          web_sources: [],
        };
        return HttpResponse.json<ConversationDetail>(
          loads === 1
            ? detail
            : { ...detail, messages: [...detail.messages, message, ...saved], question },
        );
      });
    },
  },
  rename: {
    /** Saves nothing: answers with the fixture conversation under its new title. */
    ok: http.patch<{ conversationId: string }, ConversationUpdate>(
      one,
      async ({ params, request }) => {
        const conversation = conversations.find(
          (candidate) => candidate.id === Number(params.conversationId),
        );
        if (!conversation) {
          return conversationNotFound(params.conversationId);
        }
        const { title } = await request.json();
        return HttpResponse.json<ConversationRead>({ ...conversation, title });
      },
    ),
    notFound: http.patch(one, ({ params }) => conversationNotFound(params.conversationId)),
    loading: http.patch(one, staysLoading()),
    unreachable: http.patch(one, () => HttpResponse.error()),
  },
  delete: {
    ok: http.delete(one, noContent),
    notFound: http.delete(one, ({ params }) => conversationNotFound(params.conversationId)),
    loading: http.delete(one, staysLoading()),
    unreachable: http.delete(one, () => HttpResponse.error()),
  },
  /** One variant per kind of reply; see `replies` in the fixtures. */
  send: {
    rulesAnswer: replyWith(replies.rulesAnswer),
    recommendation: replyWith(replies.recommendation),
    clarification: replyWith(replies.clarification),
    webAnswer: replyWith(replies.webAnswer),
    error: replyWith(replies.error),
    cutOff: replyWith(replies.cutOff),
    notFound: http.post(messages, ({ params }) => conversationNotFound(params.conversationId)),
    loading: http.post(messages, staysLoading("text/event-stream")),
  },
};
