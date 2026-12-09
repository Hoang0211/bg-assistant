"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { api, unwrap } from "@/api/client";
import type { RulebookRead } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RULEBOOK_LISTS_KEY, updateRulebookLists } from "@/features/rulebooks/api/queries";
import { showSaveErrors } from "@/lib/forms";

// The backend's limits on a rulebook's name: it strips whitespace, then wants 1 to 255 characters.
const schema = z.object({
  filename: z.string().trim().min(1, "Enter a name.").max(255, "Keep the name to 255 characters."),
});

/**
 * A rulebook's name as a field, with Save and Cancel; Escape cancels too. A saved name replaces
 * the old one in every list of rulebooks, which then ask again for their order. `onDone` closes
 * the form, after a save or a cancel.
 */
export function RenameRulebookForm({
  rulebook,
  onDone,
}: {
  rulebook: RulebookRead;
  onDone: () => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { filename: rulebook.filename },
  });
  const rename = useMutation({
    mutationFn: (filename: string) =>
      unwrap(
        api.PATCH("/api/rulebooks/{rulebook_id}", {
          params: { path: { rulebook_id: rulebook.id } },
          body: { filename },
        }),
      ),
    onSuccess: (renamed) => {
      // The new name shows at once; the lists then ask again, since a new name can change a
      // rulebook's place in them, and the backend's order is the one to show.
      updateRulebookLists(queryClient, (rulebooks) =>
        rulebooks.map((candidate) => (candidate.id === renamed.id ? renamed : candidate)),
      );
      void queryClient.invalidateQueries({ queryKey: RULEBOOK_LISTS_KEY });
      onDone();
    },
    onError: (error) => showSaveErrors(form, error),
  });

  const onSubmit = form.handleSubmit(({ filename }) => {
    // Nothing to save: the name is as it was, once trimmed.
    if (filename === rulebook.filename) {
      onDone();
      return;
    }
    rename.mutate(filename);
  });
  const { errors } = form.formState;
  const message = errors.filename?.message ?? errors.root?.save?.message;

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-wrap items-start gap-2">
      <Input
        aria-label="Rulebook name"
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${id}-error` : undefined}
        // The form opens when Rename is pressed, so typing goes straight into it.
        autoFocus
        className="max-w-sm flex-1"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onDone();
          }
        }}
        {...form.register("filename")}
      />
      <Button type="submit" size="sm" disabled={rename.isPending}>
        {rename.isPending ? "Saving…" : "Save"}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onDone}>
        Cancel
      </Button>
      {message && (
        <p id={`${id}-error`} role="alert" className="text-destructive w-full text-sm">
          {message}
        </p>
      )}
    </form>
  );
}
