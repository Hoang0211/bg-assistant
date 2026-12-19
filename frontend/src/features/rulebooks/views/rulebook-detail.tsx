"use client";

import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { flushSync } from "react-dom";
import { API_URL } from "@/api/client";
import { ErrorAlert } from "@/components/error-alert";
import { NotInLibrary } from "@/components/not-in-library";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { allRulebooksQuery } from "@/features/rulebooks/api/queries";
import { MoveRulebookForm } from "@/features/rulebooks/components/move-rulebook-form";
import { ReingestActions } from "@/features/rulebooks/components/reingest-actions";
import { RenameRulebookForm } from "@/features/rulebooks/components/rename-rulebook-form";
import { RulebookActions } from "@/features/rulebooks/components/rulebook-actions";
import { RulebookNotes } from "@/features/rulebooks/components/rulebook-notes";
import { RulebookStatus } from "@/features/rulebooks/components/rulebook-status";
import { RulebookText } from "@/features/rulebooks/components/rulebook-text";
import { useRulebookEditing } from "@/features/rulebooks/hooks/use-rulebook-editing";
import { pageCountText } from "@/features/rulebooks/utils/pages";
import { pollWhileIngesting } from "@/features/rulebooks/utils/status";
import { parsePositiveInt } from "@/lib/route-id";

// pdf.js needs the browser, so the viewer is loaded there only, after the page.
const PdfViewer = dynamic(
  () => import("@/features/rulebooks/components/pdf-viewer").then((module) => module.PdfViewer),
  { ssr: false, loading: () => <Skeleton className="aspect-3/4 w-full" /> },
);

/** Show page `page` in the URL's `?page=`. */
function replacePageInUrl(page: number) {
  // Replaced, not pushed: Back leaves the rulebook rather than turning its pages back. Through
  // the History API, which Next.js's router follows, so a page turn asks the server for nothing.
  window.history.replaceState(null, "", `?page=${page}`);
}

/**
 * A rulebook's page: its details and status, Rename, Move and Delete, ways to ingest it again,
 * and two tabs: its PDF at the page in the URL's `?page=` (the first if there's none), and its
 * text to correct, whose unread pages open the PDF tab at their page. The details come from the
 * library's list of rulebooks, which asks again every few seconds while any rulebook is being
 * ingested. Once deleted, it goes to the rulebooks list.
 */
export function RulebookDetail({ rulebookId }: { rulebookId: number }) {
  const router = useRouter();
  const page = parsePositiveInt(useSearchParams().get("page")) ?? 1;
  const editing = useRulebookEditing();
  const [leaving, setLeaving] = useState(false);
  const [tab, setTab] = useState("pdf");
  const rulebooks = useQuery({
    ...allRulebooksQuery(),
    refetchInterval: pollWhileIngesting,
    select: (all) => all.find((candidate) => candidate.id === rulebookId),
  });

  if (rulebooks.isPending) {
    return (
      <div role="status" aria-label="Loading the rulebook" className="space-y-3">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="aspect-3/4 w-full" />
      </div>
    );
  }
  if (rulebooks.isLoadingError) {
    return (
      <ErrorAlert
        title="Couldn't load this rulebook"
        error={rulebooks.error}
        onRetry={() => void rulebooks.refetch()}
      />
    );
  }
  const rulebook = rulebooks.data;
  if (!rulebook) {
    // Deleted here, and on the way to the rulebooks list: nothing to say about it.
    return leaving ? null : <NotInLibrary item="rulebook" />;
  }

  return (
    <article className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h1 className="font-heading text-2xl font-semibold break-all">{rulebook.filename}</h1>
          {editing.form === null && (
            <RulebookActions
              rulebook={rulebook}
              editing={editing}
              canMove
              onDeleted={() => {
                // Shown before the lists drop the rulebook, so "isn't in your library" doesn't
                // flash up while the rulebooks list loads.
                flushSync(() => setLeaving(true));
                router.push("/rulebooks");
              }}
            />
          )}
        </div>
        {editing.form === "rename" && (
          <RenameRulebookForm rulebook={rulebook} onDone={editing.close} />
        )}
        {editing.form === "move" && <MoveRulebookForm rulebook={rulebook} onDone={editing.close} />}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link href={`/games/${rulebook.game_id}`} className="underline underline-offset-3">
            {rulebook.game_name}
          </Link>
          <span className="text-muted-foreground">{pageCountText(rulebook.page_count)}</span>
          <RulebookStatus status={rulebook.status} />
        </div>
        <RulebookNotes rulebook={rulebook} />
        <ReingestActions rulebook={rulebook} />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="pdf">PDF</TabsTrigger>
          <TabsTrigger value="text">Text</TabsTrigger>
        </TabsList>
        {/* Both stay mounted, so switching keeps the PDF's page and any unsaved edit. */}
        <TabsContent value="pdf" keepMounted>
          <PdfViewer
            url={`${API_URL}/api/rulebooks/${rulebook.id}/file`}
            page={page}
            onPageChange={replacePageInUrl}
          />
        </TabsContent>
        <TabsContent value="text" keepMounted>
          <RulebookText
            rulebook={rulebook}
            onOpenPage={(opened) => {
              replacePageInUrl(opened);
              setTab("pdf");
            }}
          />
        </TabsContent>
      </Tabs>
    </article>
  );
}
