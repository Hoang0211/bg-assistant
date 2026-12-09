import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/api/errors";
import { RULEBOOKS_KEY } from "@/features/rulebooks/api/queries";
import { duplicateOf, sendRulebook, type DuplicateOf } from "@/features/rulebooks/api/uploads";
import { fileProblem } from "@/features/rulebooks/utils/uploads";

/** One file sent as a rulebook, and how it went. */
export type Upload = { key: number; gameId: number; file: File } & (
  | { state: "uploading" }
  | { state: "saved" }
  | {
      state: "failed";
      message: string;
      /** Whether sending it again may work: the request failed, rather than the file. */
      retryable: boolean;
      duplicateOf?: DuplicateOf;
    }
);

/**
 * Rulebook uploads: one request per file, all at once, so a bad file never holds up the good
 * ones, and each file's result kept until removed. A saved upload refreshes the rulebook lists.
 */
export function useRulebookUploads() {
  const queryClient = useQueryClient();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const nextKey = useRef(0);

  function settle(key: number, result: Upload) {
    setUploads((current) => current.map((upload) => (upload.key === key ? result : upload)));
  }

  function saved(key: number, gameId: number, file: File) {
    settle(key, { key, gameId, file, state: "saved" });
    // The lists ask again, so the new rulebook shows with its status, which then changes.
    void queryClient.invalidateQueries({ queryKey: RULEBOOKS_KEY });
  }

  async function send(upload: Upload) {
    const { key, gameId, file } = upload;
    try {
      await sendRulebook(gameId, file);
      saved(key, gameId, file);
    } catch (error) {
      const duplicate = duplicateOf(error);
      if (duplicate?.game_id === gameId) {
        // Already this game's: an earlier upload of it worked, though its answer was lost.
        saved(key, gameId, file);
        return;
      }
      // The backend refused the file itself (too large, unreadable, a duplicate): sending it
      // again gets the same answer. Anything else may work the next time.
      const refused = error instanceof ApiError && error.status < 500;
      settle(key, {
        key,
        gameId,
        file,
        state: "failed",
        message: duplicate
          ? `Already in your library, for ${duplicate.name}.`
          : errorMessage(error),
        retryable: !refused,
        duplicateOf: duplicate,
      });
    }
  }

  /** Send each file to the game, after checking it can be a rulebook. */
  function add(gameId: number, files: File[]) {
    const added = files.map((file): Upload => {
      const key = nextKey.current++;
      const problem = fileProblem(file);
      return problem
        ? { key, gameId, file, state: "failed", message: problem, retryable: false }
        : { key, gameId, file, state: "uploading" };
    });
    setUploads((current) => [...current, ...added]);
    for (const upload of added) {
      if (upload.state === "uploading") {
        void send(upload);
      }
    }
  }

  /** Send a failed file again. */
  function retry(key: number) {
    const upload = uploads.find((candidate) => candidate.key === key);
    if (upload?.state !== "failed" || !upload.retryable) {
      return;
    }
    const again: Upload = { key, gameId: upload.gameId, file: upload.file, state: "uploading" };
    settle(key, again);
    void send(again);
  }

  /** Forget a file's result. */
  function remove(key: number) {
    setUploads((current) => current.filter((upload) => upload.key !== key));
  }

  return { uploads, add, retry, remove };
}
