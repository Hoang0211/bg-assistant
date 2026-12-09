"use client";

import { CircleAlert, FileText } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { AddRulebooksButton } from "@/features/rulebooks/components/add-rulebooks-button";
import { fileProblem, MAX_UPLOAD_MB } from "@/features/rulebooks/utils/uploads";

/**
 * PDFs picked for a game that isn't saved yet, each removable. A file that can't be a rulebook
 * says why straight away; it isn't sent.
 */
export function PickedRulebooks({
  files,
  onAdd,
  onRemove,
}: {
  files: File[];
  onAdd: (files: File[]) => void;
  /** Remove the file at this index. */
  onRemove: (index: number) => void;
}) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id={headingId} className="text-sm font-medium">
            Rulebooks
          </h2>
          <p className="text-muted-foreground text-sm">
            PDFs up to {MAX_UPLOAD_MB} MB each, sent once the game is saved.
          </p>
        </div>
        <AddRulebooksButton onFiles={onAdd} />
      </div>
      {files.length > 0 && (
        <ul aria-label="Picked rulebooks" className="space-y-2">
          {files.map((file, index) => {
            const problem = fileProblem(file);
            return (
              <li
                // A file has no id, and the same one can be picked twice.
                key={index}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {problem ? (
                    <CircleAlert aria-hidden="true" className="text-destructive size-4" />
                  ) : (
                    <FileText aria-hidden="true" className="text-muted-foreground size-4" />
                  )}
                  <span className="truncate font-medium">{file.name}</span>
                  {problem && <span className="text-destructive">{problem}</span>}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => onRemove(index)}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
