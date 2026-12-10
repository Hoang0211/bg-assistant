import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/api/errors";
import type { ChatEvent } from "@/api/types";
import { sendMessage } from "@/features/chat/api/stream";
import { applyEvent, EMPTY_REPLY, endReply, type Reply } from "@/features/chat/utils/reply";

/**
 * A reply being written, for one chat. `stream` sends a message and builds the reply in `reply`
 * as its events arrive, then resolves with the finished reply: done, or failed with a message for
 * the user, from the backend's error, a request that got no answer, or a stream cut off. Leaving
 * the chat stops the reply, and `stream` resolves with null.
 */
export function useReplyStream() {
  const [reply, setReply] = useState<Reply | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);

  const stream = useCallback(async (conversationId: number, text: string) => {
    const controller = new AbortController();
    running.current = controller;
    setReply(EMPTY_REPLY);

    function finish(ended: Reply) {
      setReply(ended);
      return ended;
    }

    let events: AsyncGenerator<ChatEvent>;
    try {
      events = await sendMessage(conversationId, text, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) {
        return null;
      }
      return finish({ ...EMPTY_REPLY, status: "failed", error: errorMessage(error) });
    }
    let current = EMPTY_REPLY;
    try {
      for await (const event of events) {
        current = applyEvent(current, event);
        setReply(current);
      }
    } catch {
      if (controller.signal.aborted) {
        return null;
      }
      // The connection dropped: the reply ends as cut off.
    }
    return finish(endReply(current));
  }, []);

  const clear = useCallback(() => setReply(null), []);

  return { reply, stream, clear };
}
