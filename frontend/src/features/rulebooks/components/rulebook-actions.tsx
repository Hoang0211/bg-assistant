"use client";

import { ArrowRightLeft, Pencil } from "lucide-react";
import type { RulebookRead } from "@/api/types";
import { Button } from "@/components/ui/button";
import { DeleteRulebookDialog } from "@/features/rulebooks/components/delete-rulebook-dialog";
import type { RulebookEditing } from "@/features/rulebooks/hooks/use-rulebook-editing";

/**
 * A rulebook's Rename, Move (with `canMove`) and Delete. Rename and Move open their forms through
 * `editing`; `onDeleted` runs once the rulebook is deleted.
 */
export function RulebookActions({
  rulebook,
  editing,
  canMove = false,
  onDeleted,
}: {
  rulebook: RulebookRead;
  editing: RulebookEditing;
  canMove?: boolean;
  onDeleted?: () => void;
}) {
  const { open, renameButton, moveButton } = editing;
  return (
    <div className="flex gap-1">
      <Button
        ref={renameButton}
        variant="ghost"
        size="sm"
        aria-label={`Rename ${rulebook.filename}`}
        onClick={() => open("rename")}
      >
        <Pencil aria-hidden="true" />
        Rename
      </Button>
      {canMove && (
        <Button
          ref={moveButton}
          variant="ghost"
          size="sm"
          aria-label={`Move ${rulebook.filename}`}
          onClick={() => open("move")}
        >
          <ArrowRightLeft aria-hidden="true" />
          Move
        </Button>
      )}
      <DeleteRulebookDialog rulebook={rulebook} onDeleted={onDeleted} />
    </div>
  );
}
