"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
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

/**
 * A rulebook's Delete button and its confirmation. A deleted rulebook leaves every list;
 * `onDeleted` runs just before, while the lists still have it.
 */
export function DeleteRulebookDialog({
  rulebook,
  onDeleted,
}: {
  rulebook: RulebookRead;
  onDeleted?: () => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const deletion = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE("/api/rulebooks/{rulebook_id}", {
          params: { path: { rulebook_id: rulebook.id } },
        }),
      ),
    onSuccess: () => {
      setOpen(false);
      onDeleted?.();
      return updateRulebookLists(queryClient, (rulebooks) =>
        rulebooks.filter((candidate) => candidate.id !== rulebook.id),
      );
    },
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // A new try starts without the last one's error.
        if (next) {
          deletion.reset();
        }
      }}
    >
      <AlertDialogTrigger
        render={<Button variant="ghost" size="sm" aria-label={`Delete ${rulebook.filename}`} />}
      >
        <Trash2 aria-hidden="true" />
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {rulebook.filename}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its file and its text go with it, so chats can&apos;t cite it any more. This can&apos;t
            be undone.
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
