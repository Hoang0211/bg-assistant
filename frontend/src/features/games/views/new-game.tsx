"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, unwrap } from "@/api/client";
import type { GameCreate, GameRead } from "@/api/types";
import { ErrorAlert } from "@/components/error-alert";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { GAMES_KEY, gameQuery, gamesQuery } from "@/features/games/api/queries";
import { GameForm } from "@/features/games/components/game-form";
import { EMPTY_GAME_VALUES } from "@/features/games/utils/game-form";
import { PickedRulebooks } from "@/features/rulebooks/components/picked-rulebooks";
import { UploadList } from "@/features/rulebooks/components/upload-list";
import { useRulebookUploads } from "@/features/rulebooks/hooks/use-rulebook-uploads";

/**
 * The Add game form, with PDFs to add as its rulebooks. Once the game is saved, each PDF is sent
 * on its own, and the page shows how each went, with a link to the game. A game saved with no
 * PDFs goes straight to its page.
 */
export function NewGame() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const library = useQuery(gamesQuery());
  const [files, setFiles] = useState<File[]>([]);
  const [saved, setSaved] = useState<GameRead>();
  const { uploads, add, retry, remove } = useRulebookUploads();
  const create = useMutation({
    mutationFn: (game: GameCreate) => unwrap(api.POST("/api/games", { body: game })),
    onSuccess: (game) => {
      queryClient.setQueryData(gameQuery(game.id).queryKey, game);
      void queryClient.invalidateQueries({ queryKey: [...GAMES_KEY, "list"] });
      if (files.length === 0) {
        router.push(`/games/${game.id}`);
        return;
      }
      setSaved(game);
      add(game.id, files);
    },
  });

  if (saved) {
    return (
      <div className="space-y-4">
        <h1 className="font-heading text-2xl font-semibold">{saved.name} is in your library</h1>
        <p className="text-muted-foreground max-w-prose">
          Each rulebook is read once it&apos;s added, which can take a few minutes. Its status shows
          on the game&apos;s page.
        </p>
        <UploadList uploads={uploads} onRetry={retry} onRemove={remove} />
        <Link href={`/games/${saved.id}`} className={buttonVariants()}>
          Go to {saved.name}
        </Link>
      </div>
    );
  }

  let content;
  if (library.isPending) {
    content = (
      <div role="status" aria-label="Loading the form" className="max-w-2xl space-y-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  } else if (library.isLoadingError) {
    // The base-game choices and the genre suggestions come from the library.
    content = (
      <ErrorAlert
        title="Couldn't load your library"
        error={library.error}
        onRetry={() => void library.refetch()}
      />
    );
  } else {
    content = (
      <GameForm
        defaultValues={EMPTY_GAME_VALUES}
        library={library.data}
        save={create.mutateAsync}
        submitLabel="Add game"
        cancelHref="/games"
        extra={
          <PickedRulebooks
            files={files}
            onAdd={(picked) => setFiles((current) => [...current, ...picked])}
            onRemove={(index) =>
              setFiles((current) => current.filter((_, position) => position !== index))
            }
          />
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="font-heading text-2xl font-semibold">Add a game</h1>
      {content}
    </div>
  );
}
