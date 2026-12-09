"use client";

import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { ErrorAlert } from "@/components/error-alert";
import { Skeleton } from "@/components/ui/skeleton";
import { gameRulebooksQuery } from "@/features/rulebooks/api/queries";
import { AddRulebooksButton } from "@/features/rulebooks/components/add-rulebooks-button";
import { RulebookItem } from "@/features/rulebooks/components/rulebook-item";
import { UploadList } from "@/features/rulebooks/components/upload-list";
import { useRulebookUploads } from "@/features/rulebooks/hooks/use-rulebook-uploads";
import { isIngesting } from "@/features/rulebooks/utils/status";

/** How often a game's rulebooks are asked for again while any is waiting or being parsed. */
export const INGEST_POLL_MS = 3_000;

/**
 * A game's rulebooks, each with its status, and a button to add more. The list asks again every
 * few seconds while any rulebook is being ingested, so each status changes on its own.
 */
export function GameRulebooks({ gameId }: { gameId: number }) {
  const headingId = useId();
  const rulebooks = useQuery({
    ...gameRulebooksQuery(gameId),
    refetchInterval: (query) => (query.state.data?.some(isIngesting) ? INGEST_POLL_MS : false),
  });
  const { uploads, add, retry, remove } = useRulebookUploads();
  // A saved upload leaves this list: the rulebooks list above shows it now.
  const unsaved = uploads.filter((upload) => upload.gameId === gameId && upload.state !== "saved");

  let list;
  if (rulebooks.isPending) {
    list = (
      <div role="status" aria-label="Loading the rulebooks" className="space-y-2">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  } else if (rulebooks.isError) {
    list = (
      <ErrorAlert
        title="Couldn't load the rulebooks"
        error={rulebooks.error}
        onRetry={() => void rulebooks.refetch()}
      />
    );
  } else if (rulebooks.data.length === 0) {
    list = (
      <p className="text-muted-foreground text-sm">
        No rulebooks yet. Add this game&apos;s PDFs to ask questions about its rules.
      </p>
    );
  } else {
    list = (
      <ul className="space-y-2">
        {rulebooks.data.map((rulebook) => (
          <RulebookItem key={rulebook.id} rulebook={rulebook} />
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="font-heading text-lg font-semibold">
          Rulebooks
        </h2>
        <AddRulebooksButton onFiles={(files) => add(gameId, files)} />
      </div>
      {list}
      <UploadList uploads={unsaved} onRetry={retry} onRemove={remove} />
    </section>
  );
}
