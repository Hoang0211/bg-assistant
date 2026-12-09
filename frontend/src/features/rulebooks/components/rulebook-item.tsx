"use client";

import { Pencil, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { RulebookRead } from "@/api/types";
import { Button } from "@/components/ui/button";
import { DeleteRulebookDialog } from "@/features/rulebooks/components/delete-rulebook-dialog";
import { RenameRulebookForm } from "@/features/rulebooks/components/rename-rulebook-form";
import { RulebookStatus } from "@/features/rulebooks/components/rulebook-status";
import { emptyPagesWarning } from "@/features/rulebooks/utils/status";

/**
 * A rulebook in a list: its name, linking to its page, its page count and status, why its ingest
 * failed or which pages kept no text, and Rename and Delete.
 */
export function RulebookItem({ rulebook }: { rulebook: RulebookRead }) {
  const [renaming, setRenaming] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const wasRenaming = useRef(false);
  useEffect(() => {
    // Once the form closes, focus goes back to Rename rather than to the page's start.
    if (wasRenaming.current && !renaming) {
      renameButton.current?.focus();
    }
    wasRenaming.current = renaming;
  }, [renaming]);
  const warning = rulebook.status === "ready" ? emptyPagesWarning(rulebook) : null;
  const pages = rulebook.page_count === 1 ? "1 page" : `${rulebook.page_count} pages`;

  return (
    <li className="space-y-1 rounded-lg border p-3">
      {renaming ? (
        <RenameRulebookForm rulebook={rulebook} onDone={() => setRenaming(false)} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              href={`/rulebooks/${rulebook.id}`}
              className="truncate font-medium underline-offset-3 hover:underline"
            >
              {rulebook.filename}
            </Link>
            <span className="text-muted-foreground text-sm">{pages}</span>
            <RulebookStatus status={rulebook.status} />
          </div>
          <div className="flex gap-1">
            <Button
              ref={renameButton}
              variant="ghost"
              size="sm"
              aria-label={`Rename ${rulebook.filename}`}
              onClick={() => setRenaming(true)}
            >
              <Pencil aria-hidden="true" />
              Rename
            </Button>
            <DeleteRulebookDialog rulebook={rulebook} />
          </div>
        </div>
      )}
      {rulebook.status === "failed" && rulebook.error && (
        <p className="text-destructive text-sm">{rulebook.error}</p>
      )}
      {warning && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          {warning}
        </p>
      )}
    </li>
  );
}
