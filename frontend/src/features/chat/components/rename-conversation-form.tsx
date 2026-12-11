"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { api, unwrap } from "@/api/client";
import type { ConversationRead } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { conversationsQuery } from "@/features/chat/api/queries";
import { showSaveErrors } from "@/lib/forms";

// The backend's limits on a chat's title: it strips whitespace, then wants 1 to 200 characters.
const schema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(200, "Keep the title to 200 characters."),
});

/**
 * A chat's title as a field, with Save and Cancel; Escape cancels too. A saved title replaces the
 * old one in the list of chats, where the chat keeps its place: a rename doesn't count as using
 * it. `onDone` closes the form, after a save or a cancel.
 */
export function RenameConversationForm({
  conversation,
  onDone,
}: {
  conversation: ConversationRead;
  onDone: () => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { title: conversation.title },
  });
  const rename = useMutation({
    mutationFn: (title: string) =>
      unwrap(
        api.PATCH("/api/chat/{conversation_id}", {
          params: { path: { conversation_id: conversation.id } },
          body: { title },
        }),
      ),
    onSuccess: (renamed) => {
      queryClient.setQueryData(conversationsQuery().queryKey, (conversations) =>
        conversations?.map((one) => (one.id === renamed.id ? renamed : one)),
      );
      onDone();
    },
    onError: (error) => showSaveErrors(form, error),
  });

  const onSubmit = form.handleSubmit(({ title }) => {
    // Nothing to save: the title is as it was, once trimmed.
    if (title === conversation.title) {
      onDone();
      return;
    }
    rename.mutate(title);
  });
  const { errors } = form.formState;
  const message = errors.title?.message ?? errors.root?.save?.message;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-2">
      <Input
        aria-label="Chat title"
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${id}-error` : undefined}
        // The form opens when Rename is pressed, so typing goes straight into it.
        autoFocus
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // It cancels the rename only, not also the panel the chats are in on narrow screens.
            event.stopPropagation();
            onDone();
          }
        }}
        {...form.register("title")}
      />
      {message && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {message}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={rename.isPending}>
          {rename.isPending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
