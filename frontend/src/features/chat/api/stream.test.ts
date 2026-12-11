import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import type { ChatEvent } from "@/api/types";
import { readEvents, sendMessage } from "@/features/chat/api/stream";
import { chatHandlers } from "@/mocks/chat";
import { url } from "@/mocks/responses";
import { server } from "@/mocks/server";

/** A body that arrives in these chunks. */
function body(chunks: (string | Uint8Array)[]) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
}

async function collect(events: AsyncGenerator<ChatEvent>) {
  const collected: ChatEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

const DONE = '{"type":"done"}';
const done: ChatEvent = { type: "done" };
const hi: ChatEvent = { type: "token", text: "Hi" };
const cafe = new TextEncoder().encode('data: {"type":"token","text":"Café"}\n\n');
const eAcute = cafe.indexOf(0xc3); // the first of é's two bytes

describe("readEvents", () => {
  it.each([
    [
      "an event at each blank line",
      [`data: ${DONE}\n\ndata: {"type":"token","text":"Hi"}\n\n`],
      [done, hi],
    ],
    ["an event split between chunks", ['data: {"type":"tok', 'en","text":"Hi"}\n', "\n"], [hi]],
    ["lines ending in \\r\\n, split between the two", [`data: ${DONE}\r`, "\n\r\n"], [done]],
    ["a comment line skipped", [`: ping\n\ndata: ${DONE}\n\n`], [done]],
    ["other fields skipped", [`event: message\nid: 1\ndata: ${DONE}\n\n`], [done]],
    ["data lines joined", ['data: {"type":"token",\ndata: "text":"Hi"}\n\n'], [hi]],
    [
      "an event the stream ends before finishing dropped",
      [`data: ${DONE}\n\ndata: ${DONE}\n`],
      [done],
    ],
    [
      "a character split between chunks",
      [cafe.slice(0, eAcute + 1), cafe.slice(eAcute + 1)],
      [{ type: "token", text: "Café" }],
    ],
  ] satisfies [string, (string | Uint8Array)[], ChatEvent[]][])(
    "reads %s",
    async (_, chunks, expected) => {
      expect(await collect(readEvents(body(chunks)))).toEqual(expected);
    },
  );

  it("stops the download when the caller stops reading early", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`data: ${DONE}\n\n`));
      },
      cancel,
    });

    for await (const event of readEvents(stream)) {
      expect(event).toEqual(done);
      break;
    }

    expect(cancel).toHaveBeenCalled();
  });
});

describe("sendMessage", () => {
  it("sends the text to the conversation and yields the reply's events", async () => {
    const requests: { path: string; body: unknown }[] = [];
    server.use(
      http.post(url("/chat/:conversationId/messages"), async ({ request }) => {
        requests.push({ path: new URL(request.url).pathname, body: await request.json() });
        return new HttpResponse(`data: {"type":"token","text":"Hi"}\n\ndata: ${DONE}\n\n`, {
          headers: { "Content-Type": "text/event-stream" },
        });
      }),
    );

    const events = await collect(await sendMessage(7, "How do I set up?"));

    expect(events).toEqual([hi, done]);
    expect(requests).toEqual([
      { path: "/api/chat/7/messages", body: { text: "How do I set up?" } },
    ]);
  });

  it("rejects with the backend's error for a missing conversation", async () => {
    server.use(chatHandlers.send.notFound);

    await expect(sendMessage(99, "Hi")).rejects.toMatchObject({
      constructor: ApiError,
      status: 404,
    });
  });
});
