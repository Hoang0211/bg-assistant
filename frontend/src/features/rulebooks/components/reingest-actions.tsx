"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, RotateCcw } from "lucide-react";
import { useState } from "react";
import { api, unwrap } from "@/api/client";
import { errorMessage } from "@/api/errors";
import type { RulebookRead } from "@/api/types";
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
import { updateRulebookLists } from "@/features/rulebooks/api/queries";
import { isIngesting } from "@/features/rulebooks/utils/status";

/**
 * Queue a rulebook to be ingested again. The answer is the rulebook waiting its turn, which
 * replaces it in every list, so the lists start asking for its status.
 */
function useIngest(rulebook: RulebookRead, onQueued?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reparse: boolean) =>
      unwrap(
        api.POST("/api/rulebooks/{rulebook_id}/ingest", {
          params: { path: { rulebook_id: rulebook.id } },
          body: { reparse },
        }),
      ),
    onSuccess: (queued) => {
      updateRulebookLists(queryClient, (rulebooks) =>
        rulebooks.map((candidate) => (candidate.id === queued.id ? queued : candidate)),
      );
      onQueued?.();
    },
  });
}

function pagesText(count: number) {
  return count === 1 ? "its page" : `all ${count} pages`;
}

/**
 * Parse again's button and its confirmation, which says the model reads every page again, for
 * credit, and that the text it has now, edits included, is replaced.
 */
function ParseAgainDialog({ rulebook }: { rulebook: RulebookRead }) {
  const [open, setOpen] = useState(false);
  const parse = useIngest(rulebook, () => setOpen(false));

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // A new try starts without the last one's error.
        if (next) {
          parse.reset();
        }
      }}
    >
      <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
        <RefreshCw aria-hidden="true" />
        Parse again
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Parse {rulebook.filename} again?</AlertDialogTitle>
          <AlertDialogDescription>
            The model reads {pagesText(rulebook.page_count)} again, which uses OpenAI credit. The
            text it has now, with any edits to it, is replaced.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {parse.isError && (
          <p role="alert" className="text-destructive text-sm">
            {errorMessage(parse.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button disabled={parse.isPending} onClick={() => parse.mutate(true)}>
            {parse.isPending ? "Starting…" : "Parse again"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Ways to ingest a rulebook again, for one that isn't being ingested. A failed one can Retry,
 * which keeps the pages already parsed and reads only the rest. A ready or failed one can Parse
 * again, which reads every page.
 */
export function ReingestActions({ rulebook }: { rulebook: RulebookRead }) {
  const retry = useIngest(rulebook);

  if (isIngesting(rulebook)) {
    return null;
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {rulebook.status === "failed" && (
          <Button size="sm" disabled={retry.isPending} onClick={() => retry.mutate(false)}>
            <RotateCcw aria-hidden="true" />
            {retry.isPending ? "Retrying…" : "Retry"}
          </Button>
        )}
        <ParseAgainDialog rulebook={rulebook} />
      </div>
      {retry.isError && (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(retry.error)}
        </p>
      )}
    </div>
  );
}
