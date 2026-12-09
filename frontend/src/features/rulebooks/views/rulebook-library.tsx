"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ErrorAlert } from "@/components/error-alert";
import { Skeleton } from "@/components/ui/skeleton";
import { allRulebooksQuery } from "@/features/rulebooks/api/queries";
import { RulebookItem } from "@/features/rulebooks/components/rulebook-item";
import { pollWhileIngesting } from "@/features/rulebooks/utils/status";

/**
 * Every rulebook in the library, by game, each with its status and its actions, including moving
 * it to another game. The list asks again every few seconds while any rulebook is being ingested.
 */
export function RulebookLibrary() {
  const rulebooks = useQuery({ ...allRulebooksQuery(), refetchInterval: pollWhileIngesting });

  if (rulebooks.isPending) {
    return (
      <div role="status" aria-label="Loading the rulebooks" className="space-y-2">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }
  if (rulebooks.isLoadingError) {
    return (
      <ErrorAlert
        title="Couldn't load the rulebooks"
        error={rulebooks.error}
        onRetry={() => void rulebooks.refetch()}
      />
    );
  }
  if (rulebooks.data.length === 0) {
    return (
      <div className="rounded-xl border border-dashed p-8 text-center">
        <p className="font-medium">No rulebooks yet</p>
        <p className="text-muted-foreground mt-1 text-sm">
          Add a game&apos;s PDFs from its page in{" "}
          <Link href="/games" className="underline underline-offset-3">
            Games
          </Link>
          .
        </p>
      </div>
    );
  }
  return (
    <ul aria-label="Rulebooks" className="space-y-2">
      {rulebooks.data.map((rulebook) => (
        <RulebookItem key={rulebook.id} rulebook={rulebook} inLibrary />
      ))}
    </ul>
  );
}
