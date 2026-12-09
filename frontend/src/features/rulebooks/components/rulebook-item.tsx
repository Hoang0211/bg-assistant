"use client";

import Link from "next/link";
import type { RulebookRead } from "@/api/types";
import { MoveRulebookForm } from "@/features/rulebooks/components/move-rulebook-form";
import { RenameRulebookForm } from "@/features/rulebooks/components/rename-rulebook-form";
import { RulebookActions } from "@/features/rulebooks/components/rulebook-actions";
import { RulebookNotes } from "@/features/rulebooks/components/rulebook-notes";
import { RulebookStatus } from "@/features/rulebooks/components/rulebook-status";
import { useRulebookEditing } from "@/features/rulebooks/hooks/use-rulebook-editing";
import { pageCountText } from "@/features/rulebooks/utils/pages";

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
  const editing = useRulebookEditing();

  return (
    <li className="space-y-1 rounded-lg border p-3">
      {editing.form === "rename" && (
        <RenameRulebookForm rulebook={rulebook} onDone={editing.close} />
      )}
      {editing.form === "move" && <MoveRulebookForm rulebook={rulebook} onDone={editing.close} />}
      {editing.form === null && (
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
            <span className="text-muted-foreground text-sm">
              {pageCountText(rulebook.page_count)}
            </span>
            <RulebookStatus status={rulebook.status} />
          </div>
          <RulebookActions rulebook={rulebook} editing={editing} canMove={inLibrary} />
        </div>
      )}
      <RulebookNotes rulebook={rulebook} />
    </li>
  );
}
