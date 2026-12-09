import { queryOptions } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";

/** Every game query's key starts with this, so invalidating it marks them all out of date. */
export const GAMES_KEY = ["games"] as const;

/** The library's games in name order, or those whose name contains `q`, in any case. */
export function gamesQuery(q = "") {
  return queryOptions({
    queryKey: [...GAMES_KEY, "list", { q }],
    queryFn: ({ signal }) =>
      unwrap(api.GET("/api/games", { params: { query: q ? { q } : {} }, signal })),
  });
}

/** One game, by id. */
export function gameQuery(gameId: number) {
  return queryOptions({
    queryKey: [...GAMES_KEY, "detail", gameId],
    queryFn: ({ signal }) =>
      unwrap(api.GET("/api/games/{game_id}", { params: { path: { game_id: gameId } }, signal })),
  });
}
