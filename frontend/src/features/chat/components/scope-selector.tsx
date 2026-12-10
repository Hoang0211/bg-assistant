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
 * the base game only, since the assistant then doesn't ask.
 *
 * Once the chat is started, it's `locked`: the game is then changed in the conversation, by naming
 * another one, so the assistant reads when it changed. A change made here would leave no trace in
 * what it reads, and its earlier answers would seem to be about the wrong game.
 */
export function ScopeSelector({
  scope,
  locked,
  onChange,
}: {
  scope: ChatScope;
  locked: boolean;
  onChange: (scope: ChatScope) => void;
}) {
  const id = useId();
  const games = useQuery(gamesQuery());
  const all = games.data ?? [];
  const choices = all.filter((game) => !game.is_expansion || game.base_game_id == null);
  const expansions = all.filter(
    (game) => game.base_game_id != null && game.base_game_id === scope.game_id,
  );
  const error = games.isLoadingError
    ? `Couldn't load your games. ${errorMessage(games.error)}`
    : undefined;
  const described = [locked && `${id}-locked`, error && `${id}-error`].filter(Boolean).join(" ");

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
          disabled={locked || games.isPending}
          aria-describedby={described || undefined}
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
            aria-describedby={locked ? `${id}-locked` : `${id}-expansions-hint`}
          >
            <legend className="float-left mr-2 text-sm font-medium">Expansions in play</legend>
            {expansions.map((expansion) => (
              <Label key={expansion.id} className="font-normal">
                <Checkbox
                  checked={scope.expansion_ids.includes(expansion.id)}
                  disabled={locked}
                  onCheckedChange={(checked) => setExpansion(expansion.id, checked)}
                />
                {expansion.name}
              </Label>
            ))}
          </fieldset>
          {!locked && (
            <p id={`${id}-expansions-hint`} className="text-muted-foreground text-sm">
              Tick the expansions you play with. With none ticked, answers cover the base game only.
            </p>
          )}
        </>
      )}
      {locked && (
        <p id={`${id}-locked`} className="text-muted-foreground text-sm">
          To ask about another game or expansion, name it in your message, or start a new chat.
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
