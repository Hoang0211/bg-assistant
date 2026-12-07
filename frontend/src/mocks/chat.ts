import { delay, http, HttpResponse } from "msw";
import type {
  ChatEvent,
  ChatScope,
  ConversationCreate,
  ConversationDetail,
  ConversationRead,
  ConversationUpdate,
} from "@/api/types";
import { conversationDetails, conversations, replies } from "@/mocks/fixtures";
import { noContent, notFound, ruleViolation, staysLoading, url } from "@/mocks/responses";

const list = url("/chat");
const one = url("/chat/:conversationId");
const messages = url("/chat/:conversationId/messages");
const scope = url("/chat/:conversationId/scope");

/** The pause between a mock reply's events, so the UI can be seen streaming. */
export const STREAM_STEP_MS = 20;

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
        await delay(STREAM_STEP_MS);
      }
      controller.close();
    },
  });
  return new HttpResponse(body, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
}

function replyWith(events: ChatEvent[]) {
  return http.post(messages, ({ params }) =>
    conversations.some((conversation) => conversation.id === Number(params.conversationId))
      ? stream(events)
      : conversationNotFound(params.conversationId),
  );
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
  },
  create: {
    /** Saves nothing: answers with a new conversation titled with the first message. */
    ok: http.post<never, ConversationCreate>(list, async ({ request }) => {
      const { message } = await request.json();
      return HttpResponse.json<ConversationRead>(
        { id: 100, title: conversationTitle(message), updated_at: "2026-12-07T12:00:00Z" },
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
  },
  delete: {
    ok: http.delete(one, noContent),
    notFound: http.delete(one, ({ params }) => conversationNotFound(params.conversationId)),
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
  setScope: {
    /** Saves nothing: answers with the sent scope, as the backend does. */
    ok: http.patch<{ conversationId: string }, ChatScope>(scope, async ({ request }) =>
      HttpResponse.json<ChatScope>(await request.json()),
    ),
    waitingOnQuestion: http.patch(scope, () =>
      ruleViolation(
        "the conversation is waiting on a question: answer it before changing the game",
      ),
    ),
    notFound: http.patch(scope, ({ params }) => conversationNotFound(params.conversationId)),
  },
};
