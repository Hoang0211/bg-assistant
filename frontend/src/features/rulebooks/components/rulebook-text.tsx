"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { api, unwrap } from "@/api/client";
import type { RulebookRead } from "@/api/types";
import { ErrorAlert } from "@/components/error-alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { replaceInRulebookLists, rulebookMarkdownQuery } from "@/features/rulebooks/api/queries";
import { blankPages, firstWrongPage } from "@/features/rulebooks/utils/markdown";
import { pagesText } from "@/features/rulebooks/utils/pages";
import { isIngesting } from "@/features/rulebooks/utils/status";
import { showSaveErrors } from "@/lib/forms";

/** What's wrong with the page lines, from the first page whose line isn't where it should be. */
function pageLineMessage(page: number, pageCount: number) {
  const where =
    page > pageCount
      ? `There's a page line after <!-- page ${pageCount} -->, the last page's.`
      : `The <!-- page ${page} --> line is missing, out of order or not alone on its line.`;
  return `${where} Keep each page's line as it was: chats cite pages from them.`;
}

/** The text, checked as the backend checks it: every page's line, 1 to `pageCount` in order. */
function markdownSchema(pageCount: number) {
  return z.object({ markdown: z.string() }).superRefine(({ markdown }, context) => {
    const page = firstWrongPage(markdown, pageCount);
    if (page !== null) {
      context.addIssue({
        code: "custom",
        path: ["markdown"],
        message: pageLineMessage(page, pageCount),
      });
    }
  });
}

/**
 * The rulebook's Markdown as a field, with Save and Discard changes. A save queues the rulebook
 * to be ingested from the text, with no model call; while it's ingested the text can't be edited.
 */
function MarkdownForm({ rulebook, markdown }: { rulebook: RulebookRead; markdown: string }) {
  const id = useId();
  const queryClient = useQueryClient();
  const ingesting = isIngesting(rulebook);
  const form = useForm({
    resolver: zodResolver(markdownSchema(rulebook.page_count)),
    // Follows the stored text when it's fetched again or saved, keeping anything typed over it.
    // Every reset takes this option too, so Discard turns it off.
    values: { markdown },
    resetOptions: { keepDirtyValues: true },
  });
  const save = useMutation({
    mutationFn: (text: string) =>
      unwrap(
        api.PUT("/api/rulebooks/{rulebook_id}/markdown", {
          params: { path: { rulebook_id: rulebook.id } },
          body: { markdown: text },
        }),
      ),
    onSuccess: (queued, text) => {
      // The saved text is no longer an edit: without this the field stays marked as typed over,
      // and keeps it over the text a later parse writes.
      form.reset({ markdown: text }, { keepDirtyValues: false });
      queryClient.setQueryData(rulebookMarkdownQuery(rulebook.id).queryKey, { markdown: text });
      replaceInRulebookLists(queryClient, queued);
    },
    onError: (error) => showSaveErrors(form, error),
  });

  // A failed parse's pages it never reached, or couldn't read, come with empty lines.
  const blank = rulebook.status === "failed" ? blankPages(markdown) : [];

  const { errors, isDirty } = form.formState;
  const message = errors.markdown?.message ?? errors.root?.save?.message;
  const describedBy = [
    `${id}-help`,
    blank.length > 0 && `${id}-blank`,
    ingesting && `${id}-ingesting`,
    message && `${id}-error`,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <form
      onSubmit={form.handleSubmit(({ markdown: text }) => save.mutate(text))}
      noValidate
      className="space-y-3"
    >
      <p id={`${id}-help`} className="text-muted-foreground text-sm">
        Fix what the model misread, then save: the rulebook is indexed again from your text, with no
        model call. Each <code className="whitespace-nowrap">&lt;!-- page N --&gt;</code> line marks
        where a page starts, and chats cite pages from them, so keep each one as it is, alone on its
        line.
      </p>
      {blank.length > 0 && (
        <p id={`${id}-blank`} className="text-sm">
          No text yet on {pagesText(blank)}. Type it in from the PDF and save, or use Retry to read
          them. Parse again reads every page from the start.
        </p>
      )}
      {ingesting && (
        <p id={`${id}-ingesting`} className="text-sm">
          Editing is off until the rulebook is ingested.
        </p>
      )}
      <Textarea
        aria-label="Rulebook text"
        aria-invalid={message ? true : undefined}
        aria-describedby={describedBy}
        // Also while saving: the saved text then takes the field's place.
        readOnly={ingesting || save.isPending}
        spellCheck={false}
        className="field-sizing-fixed h-[70vh] font-mono"
        {...form.register("markdown")}
      />
      {message && (
        // No ligatures, which would draw each line's "-->" as an arrow.
        <p
          id={`${id}-error`}
          role="alert"
          className="text-destructive text-sm [font-variant-ligatures:none]"
        >
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!isDirty || ingesting || save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!isDirty || save.isPending}
          onClick={() => form.reset(undefined, { keepDirtyValues: false })}
        >
          Discard changes
        </Button>
      </div>
    </form>
  );
}

/**
 * A rulebook's text, the Markdown its chunks are built from, to read and correct. There's none
 * until every page is parsed, but for a failed parse's: its pages left can be typed in. Once an
 * ingest finishes, the text is fetched again, since a parse writes it anew.
 */
export function RulebookText({ rulebook }: { rulebook: RulebookRead }) {
  const queryClient = useQueryClient();
  const text = useQuery(rulebookMarkdownQuery(rulebook.id));
  const ingesting = isIngesting(rulebook);
  const wasIngesting = useRef(ingesting);
  useEffect(() => {
    if (wasIngesting.current && !ingesting) {
      void queryClient.invalidateQueries({
        queryKey: rulebookMarkdownQuery(rulebook.id).queryKey,
      });
    }
    wasIngesting.current = ingesting;
  }, [ingesting, queryClient, rulebook.id]);

  if (text.isPending) {
    return (
      <div role="status" aria-label="Loading the text">
        <Skeleton className="h-[70vh] w-full" />
      </div>
    );
  }
  if (text.isLoadingError) {
    return (
      <ErrorAlert
        title="Couldn't load the text"
        error={text.error}
        onRetry={() => void text.refetch()}
      />
    );
  }
  if (text.data.markdown === null) {
    return (
      <p className="text-muted-foreground text-sm">
        The text shows here once every page is parsed.
      </p>
    );
  }
  return <MarkdownForm rulebook={rulebook} markdown={text.data.markdown} />;
}
