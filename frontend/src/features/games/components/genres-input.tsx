"use client";

import { X } from "lucide-react";
import { useId, useState, type ComponentProps } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { normalizeGenre } from "@/features/games/utils/game-form";

/**
 * A game's genres as tags, each removable. Typing a genre and pressing Enter or a comma adds it,
 * as does leaving the field; several can be pasted, separated by commas. The field suggests the
 * `suggestions` the game doesn't have yet. Genres are kept as the backend stores them: trimmed,
 * lowercased and each once.
 */
export function GenresInput({
  value,
  onChange,
  suggestions,
  ...inputProps
}: {
  value: string[];
  onChange: (genres: string[]) => void;
  suggestions: string[];
} & Omit<ComponentProps<"input">, "value" | "onChange" | "list">) {
  const listId = useId();
  const [draft, setDraft] = useState("");

  function addDraft() {
    const added = draft.split(",").map(normalizeGenre).filter(Boolean);
    setDraft("");
    const genres = [...new Set([...value, ...added])];
    if (genres.length > value.length) {
      onChange(genres);
    }
  }

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul aria-label="Genres" className="flex flex-wrap gap-1.5">
          {value.map((genre) => (
            <li key={genre}>
              <Badge variant="secondary" className="gap-0.5 pr-0.5">
                {genre}
                <button
                  type="button"
                  aria-label={`Remove ${genre}`}
                  className="hover:bg-foreground/10 focus-visible:ring-ring/50 rounded-full p-0.5 outline-none focus-visible:ring-2"
                  onClick={() => onChange(value.filter((candidate) => candidate !== genre))}
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {/* Before the field: space-y puts a margin under every child but the last, even a hidden one. */}
      <datalist id={listId}>
        {suggestions
          .filter((genre) => !value.includes(genre))
          .map((genre) => (
            <option key={genre} value={genre} />
          ))}
      </datalist>
      <Input
        {...inputProps}
        list={listId}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === ",") {
            // Enter would send the form, and a comma would stay in the field.
            event.preventDefault();
            addDraft();
          }
        }}
        onBlur={(event) => {
          addDraft();
          inputProps.onBlur?.(event);
        }}
      />
    </div>
  );
}
