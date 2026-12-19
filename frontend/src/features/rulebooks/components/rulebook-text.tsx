"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { api, unwrap } from "@/api/client";
import type { RulebookRead, UnreadPage } from "@/api/types";
import { ErrorAlert } from "@/components/error-alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { replaceInRulebookLists, rulebookMarkdownQuery } from "@/features/rulebooks/api/queries";
import { firstWrongPage, unreadPages } from "@/features/rulebooks/utils/markdown";
import { pagesText } from "@/features/rulebooks/utils/pages";
import { isIngesting } from "@/features/rulebooks/utils/status";
import { capitalized } from "@/lib/text";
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

/** The `<!-- blank -->` mark, as code in a sentence. */
const blankMark = <code className="whitespace-nowrap">&lt;!-- blank --&gt;</code>;

/**
 * An incomplete rulebook's unread pages, each opening the PDF at that page, with why the model's
 * last try at it failed, if it was tried.
 */
function UnreadPagesNote({
  id,
  pages,
  onOpenPage,
}: {
  id: string;
  pages: UnreadPage[];
  onOpenPage: (page: number) => void;
}) {
  return (
    <div id={id} className="space-y-1 text-sm">
      <p>
        Not read yet, so the rulebook can&apos;t be searched: type these pages in from the PDF, mark
        a blank one with {blankMark}, or leave them for Retry.
      </p>
      <ul aria-label="Unread pages" className="list-disc space-y-0.5 pl-5">
        {pages.map(({ page, reason }) => (
          <li key={page}>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0"
              onClick={() => onOpenPage(page)}
            >
              Page {page}
            </Button>
            {reason && (
              <span className="text-muted-foreground"> (the last read failed: {reason})</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The confirmation before a save leaves pages of a whole text empty: they count as unread, so the
 * rulebook isn't searched until they're typed in or read by Retry.
 */
function LeaveEmptyDialog({
  pages,
  onSave,
  onCancel,
}: {
  pages: number[];
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <AlertDialog
      open={pages.length > 0}
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave {pagesText(pages)} empty?</AlertDialogTitle>
          <AlertDialogDescription>
            A page with nothing under its line counts as unread, so the rulebook can&apos;t be
            searched until it&apos;s typed in or Retry has the model read it, which uses OpenAI
            credit. For a blank page, put {blankMark} under its line instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button onClick={onSave}>Save anyway</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The rulebook's Markdown as a field, with Save and Discard changes. A save with every page read
 * queues the rulebook to be indexed from the text, with no model call; one that leaves pages empty
 * makes it incomplete, after asking if its text was whole. While it's ingested the text can't be
 * edited. An incomplete rulebook's unread pages are listed, to open in the PDF.
 */
function MarkdownForm({
  rulebook,
  markdown,
  unread,
  onOpenPage,
}: {
  rulebook: RulebookRead;
  markdown: string;
  unread: UnreadPage[];
  onOpenPage: (page: number) => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const ingesting = isIngesting(rulebook);
  // The text waiting for Save anyway, with the pages it leaves empty.
  const [unconfirmed, setUnconfirmed] = useState<{ text: string; pages: number[] } | null>(null);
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
    onSuccess: (saved, text) => {
      const { queryKey } = rulebookMarkdownQuery(rulebook.id);
      // The saved text is no longer an edit: without this the field stays marked as typed over,
      // and keeps it over the text a later parse writes.
      form.reset({ markdown: text }, { keepDirtyValues: false });
      queryClient.setQueryData(queryKey, (stored) => stored && { ...stored, markdown: text });
      if (saved.status === "incomplete") {
        // Ask for the unread pages again: only the backend knows why each failed.
        void queryClient.invalidateQueries({ queryKey });
      }
      replaceInRulebookLists(queryClient, saved);
    },
    onError: (error) => showSaveErrors(form, error),
  });
  // A save's note is about the pages it left: an ingest started after it reads or replaces them.
  const resetSave = save.reset;
  useEffect(() => {
    if (ingesting) {
      resetSave();
    }
  }, [ingesting, resetSave]);

  const { errors, isDirty } = form.formState;
  const message = errors.markdown?.message ?? errors.root?.save?.message;
  const showUnread = rulebook.status === "incomplete" && unread.length > 0;
  // A save that left pages unread made the rulebook incomplete, not queued.
  const leftToRead = save.isSuccess && !isDirty ? unreadPages(save.variables) : [];
  const describedBy = [
    `${id}-help`,
    showUnread && `${id}-unread`,
    ingesting && `${id}-ingesting`,
    message && `${id}-error`,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <form
      onSubmit={form.handleSubmit(({ markdown: text }) => {
        // An incomplete rulebook isn't searched already: only a whole text's save asks first.
        const pages = rulebook.status === "incomplete" ? [] : unreadPages(text);
        if (pages.length > 0) {
          setUnconfirmed({ text, pages });
        } else {
          save.mutate(text);
        }
      })}
      noValidate
      className="space-y-3"
    >
      <div id={`${id}-help`} className="text-muted-foreground space-y-1 text-sm">
        <p>
          Fix what the model misread, then save: the rulebook is indexed again from your text, with
          no model call.
        </p>
        <ul className="list-disc space-y-0.5 pl-5">
          <li>
            <code className="whitespace-nowrap">&lt;!-- page N --&gt;</code> marks where a page
            starts. Chats cite pages from these lines, so keep each one as it is, alone on its line.
          </li>
          <li>{blankMark} under a page&apos;s line marks the page read and blank.</li>
          <li>
            A page with nothing under its line isn&apos;t read yet, and the rulebook isn&apos;t
            searched until it&apos;s typed in, marked blank or read by Retry.
          </li>
        </ul>
      </div>
      {showUnread && <UnreadPagesNote id={`${id}-unread`} pages={unread} onOpenPage={onOpenPage} />}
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
      {leftToRead.length > 0 && (
        <p role="status" className="text-sm">
          Saved. {capitalized(pagesText(leftToRead))}{" "}
          {leftToRead.length === 1
            ? "is still to read: use Retry, or type it in."
            : "are still to read: use Retry, or type them in."}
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
      <LeaveEmptyDialog
        pages={unconfirmed?.pages ?? []}
        onSave={() => {
          save.mutate(unconfirmed!.text);
          setUnconfirmed(null);
        }}
        onCancel={() => setUnconfirmed(null)}
      />
    </form>
  );
}

/**
 * A rulebook's text, the Markdown its chunks are built from, to read and correct, with its unread
 * pages; `onOpenPage` opens the PDF at one. There's none until its first parse starts writing it.
 * Once an ingest finishes, the text is fetched again, since a parse writes it anew.
 */
export function RulebookText({
  rulebook,
  onOpenPage,
}: {
  rulebook: RulebookRead;
  onOpenPage: (page: number) => void;
}) {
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
        The text shows here once the rulebook is parsed.
      </p>
    );
  }
  return (
    <MarkdownForm
      rulebook={rulebook}
      markdown={text.data.markdown}
      unread={text.data.unread_pages}
      onOpenPage={onOpenPage}
    />
  );
}
