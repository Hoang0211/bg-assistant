import { TriangleAlert } from "lucide-react";
import type { RulebookRead } from "@/api/types";
import { emptyPagesWarning } from "@/features/rulebooks/utils/status";

/** Why a failed rulebook's ingest failed, or which pages of a ready one kept no text. */
export function RulebookNotes({ rulebook }: { rulebook: RulebookRead }) {
  const warning = rulebook.status === "ready" ? emptyPagesWarning(rulebook) : null;
  return (
    <>
      {rulebook.status === "failed" && rulebook.error && (
        <p className="text-destructive text-sm">{rulebook.error}</p>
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
