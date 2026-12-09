"use client";

import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { Upload } from "@/features/rulebooks/hooks/use-rulebook-uploads";

function UploadResult({ upload }: { upload: Upload }) {
  switch (upload.state) {
    case "uploading":
      return <span className="text-muted-foreground">Uploading…</span>;
    case "saved":
      return <span className="text-muted-foreground">Added</span>;
    case "failed":
      return upload.duplicateOf ? (
        <span className="text-destructive">
          Already in your library, for{" "}
          <Link
            href={`/games/${upload.duplicateOf.game_id}`}
            className="underline underline-offset-3"
          >
            {upload.duplicateOf.name}
          </Link>
          .
        </span>
      ) : (
        <span className="text-destructive">{upload.message}</span>
      );
  }
}

function UploadIcon({ state }: { state: Upload["state"] }) {
  switch (state) {
    case "uploading":
      return <Loader2 aria-hidden="true" className="text-muted-foreground size-4 animate-spin" />;
    case "saved":
      return <CircleCheck aria-hidden="true" className="text-muted-foreground size-4" />;
    case "failed":
      return <CircleAlert aria-hidden="true" className="text-destructive size-4" />;
  }
}

/**
 * Files sent as rulebooks and how each went: on its way, added, or failed with the reason. A
 * failure the next try may fix can be retried; any failure can be removed from the list.
 */
export function UploadList({
  uploads,
  onRetry,
  onRemove,
}: {
  uploads: Upload[];
  onRetry: (key: number) => void;
  onRemove: (key: number) => void;
}) {
  return (
    // Always there, even empty, so screen readers announce each file's result as it comes in.
    <div aria-live="polite">
      {uploads.length > 0 && (
        <ul aria-label="Uploads" className="space-y-2">
          {uploads.map((upload) => (
            <li
              key={upload.key}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm"
            >
              <div className="flex min-w-0 items-center gap-2">
                <UploadIcon state={upload.state} />
                <span className="truncate font-medium">{upload.file.name}</span>
                <UploadResult upload={upload} />
              </div>
              {upload.state === "failed" && (
                <div className="flex gap-1">
                  {upload.retryable && (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Retry ${upload.file.name}`}
                      onClick={() => onRetry(upload.key)}
                    >
                      Retry
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${upload.file.name}`}
                    onClick={() => onRemove(upload.key)}
                  >
                    Remove
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
