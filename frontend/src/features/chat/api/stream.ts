import { api, unwrap } from "@/api/client";
import type { ChatEvent } from "@/api/types";

/**
 * The events of a server-sent event stream, each event's `data:` lines parsed as JSON. Comment
 * lines (the backend's `: ping`) and other fields are skipped, and an event the stream ends
 * before finishing (with no blank line after it) is dropped, as the SSE standard says.
 */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      // A character's bytes may be split between chunks: the decoder keeps them until it's whole.
      buffer += decoder.decode(value, { stream: true });
      // A line ends at "\n" (with a "\r" before it, or not); the last piece waits for its end.
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines.map((piece) => piece.replace(/\r$/, ""))) {
        if (line === "") {
          if (data.length > 0) {
            yield JSON.parse(data.join("\n")) as ChatEvent;
            data = [];
          }
        } else if (line.startsWith("data:")) {
          // The space after the colon is left in: JSON skips it.
          data.push(line.slice("data:".length));
        }
      }
    }
  } finally {
    // Stops the download when the caller stops reading early.
    await reader.cancel();
  }
}

/**
 * Send a message, or the answer to the question the conversation waits on. Once the backend
 * answers, the reply's events, to read as they arrive. A missing conversation rejects with an
 * `ApiError`, and a backend that can't be reached with a `NetworkError`.
 */
export async function sendMessage(
  conversationId: number,
  text: string,
  signal?: AbortSignal,
): Promise<AsyncGenerator<ChatEvent>> {
  const body = await unwrap(
    api.POST("/api/chat/{conversation_id}/messages", {
      params: { path: { conversation_id: conversationId } },
      body: { text },
      parseAs: "stream",
      signal,
    }),
  );
  // A reply always has a body; one with none reads as a reply cut off before it began.
  return readEvents(body ?? new ReadableStream());
}
