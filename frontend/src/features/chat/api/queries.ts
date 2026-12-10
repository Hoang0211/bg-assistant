import { queryOptions } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";

/** Every chat query's key starts with this, so invalidating it marks them all out of date. */
export const CHAT_KEY = ["chat"] as const;

/** The conversations, the most recently used first. */
export function conversationsQuery() {
  return queryOptions({
    queryKey: [...CHAT_KEY, "list"],
    queryFn: ({ signal }) => unwrap(api.GET("/api/chat", { signal })),
  });
}

/** One conversation with its messages, its game and the question it waits on. */
export function conversationQuery(conversationId: number) {
  return queryOptions({
    queryKey: [...CHAT_KEY, "detail", conversationId],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/chat/{conversation_id}", {
          params: { path: { conversation_id: conversationId } },
          signal,
        }),
      ),
  });
}
