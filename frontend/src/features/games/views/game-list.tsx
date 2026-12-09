"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorAlert } from "@/components/error-alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { gamesQuery } from "@/features/games/api/queries";
import { GameRow } from "@/features/games/components/game-row";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { cn } from "@/lib/utils";

/** How long the search waits after the last key before it asks the backend. */
export const SEARCH_DELAY_MS = 300;

/** The library's games, with a search by name. */
export function GameList() {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  // Every game, to name each expansion's base game, which a search may leave out. With no
  // search it's the same query as the results, so it costs no extra request.
  const library = useQuery(gamesQuery());
  // While a new search loads, the last results stay on screen instead of a skeleton.
  const results = useQuery({ ...gamesQuery(q), placeholderData: keepPreviousData });

  const baseNames = new Map(library.data?.map((game) => [game.id, game.name]));
  const libraryIsEmpty = library.data?.length === 0;

  return (
    <div className="mt-6 space-y-4">
      {!libraryIsEmpty && (
        <div className="max-w-sm space-y-2">
          <Label htmlFor="game-search">Search by name</Label>
          <Input
            id="game-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      )}
      {results.isPending ? (
        <div role="status" aria-label="Loading games" className="space-y-3">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : results.isLoadingError ? (
        <ErrorAlert
          title="Couldn't load your games"
          error={results.error}
          onRetry={() => void results.refetch()}
        />
      ) : results.data.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          {q ? (
            <p>No games match “{q}”.</p>
          ) : (
            <>
              <p className="font-medium">No games yet</p>
              <p className="text-muted-foreground mt-1 text-sm">
                Add a game with its rulebooks, then ask about its rules in the chat.
              </p>
            </>
          )}
        </div>
      ) : (
        <ul
          aria-label="Games"
          aria-busy={results.isPlaceholderData}
          className={cn("space-y-3", results.isPlaceholderData && "opacity-60")}
        >
          {results.data.map((game) => (
            <GameRow
              key={game.id}
              game={game}
              baseName={game.base_game_id == null ? undefined : baseNames.get(game.base_game_id)}
              baseLoading={library.isPending}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
