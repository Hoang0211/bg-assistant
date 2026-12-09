import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { RulebookRead } from "@/api/types";

/** Every rulebook query's key starts with this, so invalidating it marks them all out of date. */
export const RULEBOOKS_KEY = ["rulebooks"] as const;

/** Every list of rulebooks (a game's, and later the library's) starts with this key. */
export const RULEBOOK_LISTS_KEY = [...RULEBOOKS_KEY, "list"] as const;

/** A game's rulebooks, by file name. */
export function gameRulebooksQuery(gameId: number) {
  return queryOptions({
    queryKey: [...RULEBOOK_LISTS_KEY, { gameId }],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/games/{game_id}/rulebooks", {
          params: { path: { game_id: gameId } },
          signal,
        }),
      ),
  });
}

/**
 * Change every cached list of rulebooks with `change`, as the backend's answer to a rename or a
 * delete says, so the lists show it without asking again.
 */
export function updateRulebookLists(
  queryClient: QueryClient,
  change: (rulebooks: RulebookRead[]) => RulebookRead[],
) {
  queryClient.setQueriesData<RulebookRead[]>({ queryKey: RULEBOOK_LISTS_KEY }, (rulebooks) =>
    rulebooks === undefined ? undefined : change(rulebooks),
  );
}
