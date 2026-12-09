"use client";

import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import Link from "next/link";
import { ApiError } from "@/api/client";
import { ErrorAlert } from "@/components/error-alert";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { gameQuery, gamesQuery } from "@/features/games/api/queries";
import { DeleteGameDialog } from "@/features/games/components/delete-game-dialog";
import { ExpansionNote, GenreBadges } from "@/features/games/components/game-summary";
import { formatFacts, formatPublished } from "@/features/games/utils/format";
import { GameRulebooks } from "@/features/rulebooks/components/game-rulebooks";

function NotInLibrary() {
  return (
    <div className="rounded-xl border border-dashed p-8 text-center">
      <p className="font-medium">This game isn&apos;t in your library</p>
      <p className="text-muted-foreground mt-1 text-sm">It may have been deleted.</p>
      <Link href="/games" className={buttonVariants({ variant: "outline", className: "mt-4" })}>
        Back to games
      </Link>
    </div>
  );
}

/** A game's details, its expansions and its actions. */
export function GameDetail({ gameId }: { gameId: number }) {
  const game = useQuery(gameQuery(gameId));
  // Every game, for the base game's name and this game's expansions.
  const library = useQuery(gamesQuery());

  if (game.isPending) {
    return (
      <div role="status" aria-label="Loading the game" className="space-y-3">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  if (game.isError) {
    if (game.error instanceof ApiError && game.error.status === 404) {
      return <NotInLibrary />;
    }
    return (
      <ErrorAlert
        title="Couldn't load this game"
        error={game.error}
        onRetry={() => void game.refetch()}
      />
    );
  }

  const { data } = game;
  const baseName = library.data?.find((candidate) => candidate.id === data.base_game_id)?.name;
  const expansions = library.data?.filter((candidate) => candidate.base_game_id === data.id) ?? [];
  const facts = formatFacts(data);
  const published = formatPublished(data);

  return (
    <article className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-heading text-2xl font-semibold">{data.name}</h1>
          {data.is_expansion && (
            <p className="text-muted-foreground">
              <ExpansionNote game={data} baseName={baseName} loading={library.isPending} linked />
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Link href={`/games/${data.id}/edit`} className={buttonVariants({ variant: "outline" })}>
            <Pencil aria-hidden="true" />
            Edit
          </Link>
          <DeleteGameDialog game={data} expansionCount={expansions.length} />
        </div>
      </div>

      {(facts || published || data.genres.length > 0) && (
        <div className="space-y-2">
          {facts && <p>{facts}</p>}
          {published && <p className="text-muted-foreground text-sm">{published}</p>}
          <GenreBadges genres={data.genres} />
        </div>
      )}
      {data.description && <p className="max-w-prose">{data.description}</p>}

      <GameRulebooks gameId={data.id} />

      {expansions.length > 0 && (
        <section aria-labelledby="expansions" className="space-y-2">
          <h2 id="expansions" className="font-heading text-lg font-semibold">
            Expansions
          </h2>
          <ul className="list-inside list-disc">
            {expansions.map((expansion) => (
              <li key={expansion.id}>
                <Link href={`/games/${expansion.id}`} className="underline underline-offset-3">
                  {expansion.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
