import { api, ApiError, unwrap } from "@/api/client";

/** The rulebook a duplicate upload matches, as the backend's 422 names it. */
export type DuplicateOf = { rulebook_id: number; game_id: number; name: string };

/** The rulebook a 422 says the upload duplicates, if that's what it says. */
export function duplicateOf(error: unknown): DuplicateOf | undefined {
  if (!(error instanceof ApiError) || error.status !== 422) {
    return undefined;
  }
  const body = error.body;
  const duplicate =
    typeof body === "object" && body !== null && "duplicate_of" in body
      ? body.duplicate_of
      : undefined;
  if (
    typeof duplicate === "object" &&
    duplicate !== null &&
    "rulebook_id" in duplicate &&
    typeof duplicate.rulebook_id === "number" &&
    "game_id" in duplicate &&
    typeof duplicate.game_id === "number" &&
    "name" in duplicate &&
    typeof duplicate.name === "string"
  ) {
    return { rulebook_id: duplicate.rulebook_id, game_id: duplicate.game_id, name: duplicate.name };
  }
  return undefined;
}

/** Send a PDF as one of the game's rulebooks; the new rulebook comes back waiting to be parsed. */
export function sendRulebook(gameId: number, file: File) {
  const form = new FormData();
  form.append("file", file);
  return unwrap(
    api.POST("/api/games/{game_id}/rulebooks", {
      params: { path: { game_id: gameId } },
      // The schema types the upload as a string field; the form sends the real file instead.
      body: { file: "" },
      bodySerializer: () => form,
    }),
  );
}
