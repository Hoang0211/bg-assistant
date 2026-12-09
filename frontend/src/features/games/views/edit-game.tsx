"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api, ApiError, unwrap } from "@/api/client";
import type { GameCreate } from "@/api/types";
import { ErrorAlert } from "@/components/error-alert";
import { NotInLibrary } from "@/components/not-in-library";
import { Skeleton } from "@/components/ui/skeleton";
import { GAMES_KEY, gameQuery, gamesQuery } from "@/features/games/api/queries";
import { GameForm } from "@/features/games/components/game-form";
import { valuesFromGame } from "@/features/games/utils/game-form";
import { RULEBOOKS_KEY } from "@/features/rulebooks/api/queries";

/** A game's details as a form, filled in; saving goes back to the game's page. */
export function EditGame({ gameId }: { gameId: number }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const game = useQuery(gameQuery(gameId));
  // Every game, for the base-game choices, the genre suggestions and this game's expansions.
  const library = useQuery(gamesQuery());
  const update = useMutation({
    mutationFn: (changed: GameCreate) =>
      unwrap(
        api.PATCH("/api/games/{game_id}", { params: { path: { game_id: gameId } }, body: changed }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(gameQuery(gameId).queryKey, updated);
      // Its name, place and base game show in the lists, and its name in each of its rulebooks.
      void queryClient.invalidateQueries({ queryKey: [...GAMES_KEY, "list"] });
      void queryClient.invalidateQueries({ queryKey: RULEBOOKS_KEY });
      router.push(`/games/${gameId}`);
    },
  });

  if (game.isError && game.error instanceof ApiError && game.error.status === 404) {
    return <NotInLibrary item="game" />;
  }
  if (game.isLoadingError || library.isLoadingError) {
    const failed = game.isLoadingError ? game : library;
    return (
      <ErrorAlert
        title="Couldn't load this game"
        error={failed.error}
        onRetry={() => void failed.refetch()}
      />
    );
  }
  if (game.isPending || library.isPending) {
    return (
      <div role="status" aria-label="Loading the game" className="max-w-2xl space-y-3">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="font-heading text-2xl font-semibold">Edit {game.data.name}</h1>
      <GameForm
        defaultValues={valuesFromGame(game.data)}
        library={library.data}
        save={update.mutateAsync}
        submitLabel="Save"
        cancelHref={`/games/${gameId}`}
        gameId={gameId}
        hasExpansions={library.data.some((candidate) => candidate.base_game_id === gameId)}
      />
    </div>
  );
}
