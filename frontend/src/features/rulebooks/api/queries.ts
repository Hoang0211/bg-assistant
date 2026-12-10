import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { RulebookRead } from "@/api/types";

/** Every rulebook query's key starts with this, so invalidating it marks them all out of date. */
export const RULEBOOKS_KEY = ["rulebooks"] as const;

/** Every list of rulebooks, the library's and each game's, starts with this key. */
export const RULEBOOK_LISTS_KEY = [...RULEBOOKS_KEY, "list"] as const;

/** Every rulebook in the library, by game name and then file name, each with its game's name. */
export function allRulebooksQuery() {
  return queryOptions({
    queryKey: [...RULEBOOK_LISTS_KEY, "all"],
    queryFn: ({ signal }) => unwrap(api.GET("/api/rulebooks", { signal })),
  });
}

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
 * A rulebook's Markdown, or null until every page is parsed; a failed parse's has an empty line
 * for each page left. Its key is outside the lists', so changing the lists leaves it alone.
 */
export function rulebookMarkdownQuery(rulebookId: number) {
  return queryOptions({
    queryKey: [...RULEBOOKS_KEY, rulebookId, "markdown"],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/rulebooks/{rulebook_id}/markdown", {
          params: { path: { rulebook_id: rulebookId } },
          signal,
        }),
      ),
  });
}

/**
 * Change every cached list of rulebooks with `change`, as the backend's answer to a change says,
 * so the lists show it at once, then ask for them again. Asking again drops any list request
 * already on its way, keeping the change: one read before the change would undo it, and one read
 * after another change, such as an upload, would be lost with a rollback.
 */
export function updateRulebookLists(
  queryClient: QueryClient,
  change: (rulebooks: RulebookRead[]) => RulebookRead[],
) {
  queryClient.setQueriesData<RulebookRead[]>({ queryKey: RULEBOOK_LISTS_KEY }, (rulebooks) =>
    rulebooks === undefined ? undefined : change(rulebooks),
  );
  void queryClient.invalidateQueries({ queryKey: RULEBOOK_LISTS_KEY });
}

/** Put the backend's answer for one rulebook in place of its old copy, in every cached list. */
export function replaceInRulebookLists(queryClient: QueryClient, rulebook: RulebookRead) {
  updateRulebookLists(queryClient, (rulebooks) =>
    rulebooks.map((candidate) => (candidate.id === rulebook.id ? rulebook : candidate)),
  );
}
