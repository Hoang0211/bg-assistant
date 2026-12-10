import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useReplyStream } from "@/features/chat/hooks/use-reply-stream";
import { CUT_OFF_ERROR, type Reply } from "@/features/chat/utils/reply";
import { chatHandlers } from "@/mocks/chat";
import { replies, whichGame } from "@/mocks/fixtures";
import { url } from "@/mocks/responses";
import { server } from "@/mocks/server";

const messages = url("/chat/:conversationId/messages");

/** Send "Hi" in conversation 3 and wait for the reply to end. */
async function streamed() {
  const { result } = renderHook(() => useReplyStream());
  let ended: Reply | null = null;
  await act(async () => {
    ended = await result.current.stream(3, "Hi");
  });
  return { ended: ended as Reply | null, reply: result.current.reply };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useReplyStream", () => {
  it("builds the reply as its events arrive and resolves with it once done", async () => {
    server.use(chatHandlers.send.clarification);

    const { ended, reply } = await streamed();

    expect(ended).toMatchObject({
      status: "done",
      question: {
        question: whichGame.question,
      },
    });
    expect(reply).toBe(ended);
  });

  it("fails with the backend's message when the request is refused", async () => {
    server.use(chatHandlers.send.notFound);

    const { ended } = await streamed();

    expect(ended).toMatchObject({ status: "failed", error: "conversation 3 does not exist" });
  });

  it("fails with the error event's message", async () => {
    server.use(chatHandlers.send.error);

    const { ended } = await streamed();

    expect(ended).toMatchObject({ status: "failed", error: "Something went wrong. Try again." });
  });

  it("fails as cut off when the stream ends with neither done nor an error", async () => {
    server.use(chatHandlers.send.cutOff);

    const { ended } = await streamed();

    expect(ended).toMatchObject({ status: "failed", error: CUT_OFF_ERROR });
  });

  it("fails as cut off when the connection drops", async () => {
    server.use(
      http.post(messages, () => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(`data: ${JSON.stringify(replies.rulesAnswer[1])}\n\n`),
            );
            controller.error(new TypeError("network error"));
          },
        });
        return new HttpResponse(body, { headers: { "Content-Type": "text/event-stream" } });
      }),
    );

    const { ended } = await streamed();

    expect(ended).toMatchObject({ status: "failed", error: CUT_OFF_ERROR });
  });

  it("stops when the chat is left before the backend answers, resolving with null", async () => {
    server.use(chatHandlers.send.loading);
    const { result, unmount } = renderHook(() => useReplyStream());

    const stream = result.current.stream(3, "Hi");
    unmount();

    expect(await stream).toBeNull();
  });

  it("stops the reply when the chat is left while it's written, resolving with null", async () => {
    // A real fetch, unlike MSW, fails the body's reading once its signal aborts.
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((_, init) => {
        signal = init?.signal ?? undefined;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode('data: {"type":"token","text":"When"}\n\n'),
            );
            signal?.addEventListener("abort", () => controller.error(signal?.reason));
          },
        });
        return Promise.resolve(new Response(body));
      }),
    );
    const { result, unmount } = renderHook(() => useReplyStream());

    const stream = result.current.stream(3, "Hi");
    await waitFor(() => expect(result.current.reply?.text).toBe("When"));
    unmount();

    expect(await stream).toBeNull();
    expect(signal?.aborted).toBe(true);
  });
});
