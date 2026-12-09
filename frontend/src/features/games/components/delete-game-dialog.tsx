"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { api, unwrap } from "@/api/client";
import { errorMessage } from "@/api/errors";
import type { GameRead } from "@/api/types";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { GAMES_KEY } from "@/features/games/api/queries";
import { gameRulebooksQuery, RULEBOOKS_KEY } from "@/features/rulebooks/api/queries";

/** What a game's delete does to its rulebooks; their count is undefined until they've loaded. */
function rulebooksNote(count: number | undefined): string {
  if (count === undefined) {
    return "Any rulebooks it has are deleted with it.";
  }
  if (count === 0) {
    return "";
  }
  return count === 1
    ? "Its rulebook is deleted with it."
    : `Its ${count} rulebooks are deleted with it.`;
}

/** Everything a game's delete takes with it or changes, and that it can't be undone. */
function deleteConsequences(rulebookCount: number | undefined, expansionCount: number): string {
  const expansions =
    expansionCount > 0 ? "Its expansions stay in your library, without a base game." : "";
  return [rulebooksNote(rulebookCount), expansions, "This can't be undone."]
    .filter(Boolean)
    .join(" ");
}

/**
 * A game's Delete button and its confirmation, which says what goes with the game. Once deleted,
 * it goes back to the games list.
 */
export function DeleteGameDialog({
  game,
  expansionCount,
}: {
  game: GameRead;
  expansionCount: number;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const rulebooks = useQuery(gameRulebooksQuery(game.id));
  const deletion = useMutation({
    mutationFn: () =>
      unwrap(api.DELETE("/api/games/{game_id}", { params: { path: { game_id: game.id } } })),
    onSuccess: () => {
      // Drop the game from the cached lists now, so the list doesn't show it while it refetches.
      queryClient.setQueriesData<GameRead[]>({ queryKey: [...GAMES_KEY, "list"] }, (list) =>
        list?.filter((candidate) => candidate.id !== game.id),
      );
      // Its expansions and rulebooks changed too. Nothing refetches now: this page's queries
      // would ask for a game that's gone. Each refetches when it's next shown.
      void queryClient.invalidateQueries({ queryKey: GAMES_KEY, refetchType: "none" });
      void queryClient.invalidateQueries({ queryKey: RULEBOOKS_KEY, refetchType: "none" });
      router.push("/games");
    },
  });

  return (
    <AlertDialog
      // A new try starts without the last one's error.
      onOpenChange={(open) => open && deletion.reset()}
    >
      <AlertDialogTrigger render={<Button variant="destructive" />}>
        <Trash2 aria-hidden="true" />
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {game.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {deleteConsequences(rulebooks.data?.length, expansionCount)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {deletion.isError && (
          <p role="alert" className="text-destructive text-sm">
            {errorMessage(deletion.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={deletion.isPending}
            onClick={() => deletion.mutate()}
          >
            {deletion.isPending ? "Deleting…" : "Delete"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
