import { queryOptions } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";

/** Every rulebook query's key starts with this, so invalidating it marks them all out of date. */
export const RULEBOOKS_KEY = ["rulebooks"] as const;

/** A game's rulebooks, by file name. */
export function gameRulebooksQuery(gameId: number) {
  return queryOptions({
    queryKey: [...RULEBOOKS_KEY, "game", gameId],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/games/{game_id}/rulebooks", {
          params: { path: { game_id: gameId } },
          signal,
        }),
      ),
  });
}
