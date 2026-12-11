"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, unwrap } from "@/api/client";
import { errorMessage } from "@/api/errors";
import type { ConversationRead } from "@/api/types";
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
import { conversationQuery, conversationsQuery } from "@/features/chat/api/queries";

/**
 * A chat's Delete button and its confirmation. A deleted chat leaves the list; when it's the
 * `current` one, on screen, the page goes to a new chat, since its own would only say it's gone.
 */
export function DeleteConversationDialog({
  conversation,
  current,
}: {
  conversation: ConversationRead;
  current: boolean;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const deletion = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE("/api/chat/{conversation_id}", {
          params: { path: { conversation_id: conversation.id } },
        }),
      ),
    onSuccess: () => {
      setOpen(false);
      queryClient.setQueryData(conversationsQuery().queryKey, (conversations) =>
        conversations?.filter((one) => one.id !== conversation.id),
      );
      if (current) {
        // Its page is still on screen: removing its data now would fetch it again, and show
        // that it doesn't exist before the new chat opens. The cache drops it once it's gone.
        router.replace("/");
      } else {
        queryClient.removeQueries({ queryKey: conversationQuery(conversation.id).queryKey });
      }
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
        render={
          <Button variant="ghost" size="icon-sm" aria-label={`Delete ${conversation.title}`} />
        }
      >
        <Trash2 aria-hidden="true" />
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
          <AlertDialogDescription>
            &ldquo;{conversation.title}&rdquo; and its messages go with it. This can&apos;t be
            undone.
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
