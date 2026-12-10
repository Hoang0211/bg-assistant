"use client";

import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { errorMessage } from "@/api/errors";
import type { ChatScope } from "@/api/types";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { gamesQuery } from "@/features/games/api/queries";

/**
 * The game a chat's rules questions are about, and its expansions in play. The games offered are
 * those the backend accepts: base games, and expansions whose base game isn't in the library.
 * Choosing another game clears the expansions, and a hint under them says that none ticked means
 * the base game only, since the assistant then doesn't ask. `error` is a failed change's message.
 */
export function ScopeSelector({
  scope,
  disabled,
  onChange,
  error,
}: {
  scope: ChatScope;
  disabled: boolean;
  onChange: (scope: ChatScope) => void;
  error?: string;
}) {
  const id = useId();
  const games = useQuery(gamesQuery());
  const all = games.data ?? [];
  const choices = all.filter((game) => !game.is_expansion || game.base_game_id == null);
  const expansions = all.filter(
    (game) => game.base_game_id != null && game.base_game_id === scope.game_id,
  );
  const message =
    error ??
    (games.isLoadingError ? `Couldn't load your games. ${errorMessage(games.error)}` : undefined);

  function setExpansion(expansionId: number, inPlay: boolean) {
    const others = scope.expansion_ids.filter((one) => one !== expansionId);
    onChange({ game_id: scope.game_id, expansion_ids: inPlay ? [...others, expansionId] : others });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-game`} className="text-sm font-medium">
          Game
        </label>
        <NativeSelect
          id={`${id}-game`}
          className="w-full sm:w-72"
          value={scope.game_id == null ? "" : String(scope.game_id)}
          disabled={disabled || games.isPending}
          aria-describedby={message ? `${id}-error` : undefined}
          onChange={(event) =>
            onChange({
              game_id: event.target.value ? Number(event.target.value) : null,
              expansion_ids: [],
            })
          }
        >
          <NativeSelectOption value="">
            {games.isPending ? "Loading games…" : "None: the assistant asks"}
          </NativeSelectOption>
          {choices.map((game) => (
            <NativeSelectOption key={game.id} value={String(game.id)}>
              {game.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {expansions.length > 0 && (
        <>
          <fieldset
            className="flex flex-wrap items-center gap-x-4 gap-y-2"
            aria-describedby={`${id}-expansions-hint`}
          >
            <legend className="float-left mr-2 text-sm font-medium">Expansions in play</legend>
            {expansions.map((expansion) => (
              <Label key={expansion.id} className="font-normal">
                <Checkbox
                  checked={scope.expansion_ids.includes(expansion.id)}
                  disabled={disabled}
                  onCheckedChange={(checked) => setExpansion(expansion.id, checked)}
                />
                {expansion.name}
              </Label>
            ))}
          </fieldset>
          <p id={`${id}-expansions-hint`} className="text-muted-foreground text-sm">
            Tick the expansions you play with. With none ticked, answers cover the base game only.
          </p>
        </>
      )}
      {message && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {message}
        </p>
      )}
    </div>
  );
}
