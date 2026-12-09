"use client";

import { Upload } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

/** A button that picks PDFs, several at once, and hands them to `onFiles`. */
export function AddRulebooksButton({ onFiles }: { onFiles: (files: File[]) => void }) {
  return (
    // A label for the hidden file input, so the button is the input: it opens the picker and
    // takes focus, and its ring shows while the input is focused.
    <label
      className={buttonVariants({
        variant: "outline",
        className:
          "has-focus-visible:border-ring has-focus-visible:ring-ring/50 cursor-pointer has-focus-visible:ring-3",
      })}
    >
      <Upload aria-hidden="true" />
      Add rulebooks
      <input
        type="file"
        multiple
        accept="application/pdf,.pdf"
        className="sr-only"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // Cleared, so picking the same file again (to retry it) still counts as a change.
          event.target.value = "";
          if (files.length > 0) {
            onFiles(files);
          }
        }}
      />
    </label>
  );
}
