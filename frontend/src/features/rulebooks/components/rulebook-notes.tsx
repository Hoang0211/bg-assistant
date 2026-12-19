import { TriangleAlert } from "lucide-react";
import type { RulebookRead } from "@/api/types";
import { emptyPagesWarning, unreadPagesWarning } from "@/features/rulebooks/utils/status";
import { capitalized } from "@/lib/text";

/**
 * Why a rulebook's last ingest stopped (an error as the backend wrote it, but for its first
 * letter) and how many of an incomplete one's pages aren't read, or
 * which pages of a ready one kept no text.
 */
export function RulebookNotes({ rulebook }: { rulebook: RulebookRead }) {
  const stopped = rulebook.status === "incomplete" || rulebook.status === "failed";
  const warning =
    rulebook.status === "ready" ? emptyPagesWarning(rulebook) : unreadPagesWarning(rulebook);
  return (
    <>
      {stopped && rulebook.error && (
        <p className="text-destructive text-sm">{capitalized(rulebook.error)}</p>
      )}
      {warning && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          {warning}
        </p>
      )}
    </>
  );
}
