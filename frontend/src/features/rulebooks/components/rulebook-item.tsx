"use client";

import { ArrowRightLeft, Pencil, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { RulebookRead } from "@/api/types";
import { Button } from "@/components/ui/button";
import { DeleteRulebookDialog } from "@/features/rulebooks/components/delete-rulebook-dialog";
import { MoveRulebookForm } from "@/features/rulebooks/components/move-rulebook-form";
import { RenameRulebookForm } from "@/features/rulebooks/components/rename-rulebook-form";
import { RulebookStatus } from "@/features/rulebooks/components/rulebook-status";
import { emptyPagesWarning } from "@/features/rulebooks/utils/status";

type Editing = "rename" | "move" | null;

/**
 * A rulebook in a list: its name, linking to its page, its page count and status, why its ingest
 * failed or which pages kept no text, and Rename and Delete. In the library's list (`inLibrary`)
 * it also names its game, linking to it, and can move to another game.
 */
export function RulebookItem({
  rulebook,
  inLibrary = false,
}: {
  rulebook: RulebookRead;
  inLibrary?: boolean;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef<Editing>(null);
  useEffect(() => {
    // Once a form closes, focus goes back to the button that opened it, not to the page's start.
    if (wasEditing.current && !editing) {
      (wasEditing.current === "rename" ? renameButton : moveButton).current?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);
  const close = () => setEditing(null);
  const warning = rulebook.status === "ready" ? emptyPagesWarning(rulebook) : null;
  const pages = rulebook.page_count === 1 ? "1 page" : `${rulebook.page_count} pages`;

  return (
    <li className="space-y-1 rounded-lg border p-3">
      {editing === "rename" && <RenameRulebookForm rulebook={rulebook} onDone={close} />}
      {editing === "move" && <MoveRulebookForm rulebook={rulebook} onDone={close} />}
      {editing === null && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              href={`/rulebooks/${rulebook.id}`}
              className="truncate font-medium underline-offset-3 hover:underline"
            >
              {rulebook.filename}
            </Link>
            {inLibrary && (
              <Link
                href={`/games/${rulebook.game_id}`}
                className="text-muted-foreground text-sm underline underline-offset-3"
              >
                {rulebook.game_name}
              </Link>
            )}
            <span className="text-muted-foreground text-sm">{pages}</span>
            <RulebookStatus status={rulebook.status} />
          </div>
          <div className="flex gap-1">
            <Button
              ref={renameButton}
              variant="ghost"
              size="sm"
              aria-label={`Rename ${rulebook.filename}`}
              onClick={() => setEditing("rename")}
            >
              <Pencil aria-hidden="true" />
              Rename
            </Button>
            {inLibrary && (
              <Button
                ref={moveButton}
                variant="ghost"
                size="sm"
                aria-label={`Move ${rulebook.filename}`}
                onClick={() => setEditing("move")}
              >
                <ArrowRightLeft aria-hidden="true" />
                Move
              </Button>
            )}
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
