"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { api, unwrap } from "@/api/client";
import { errorMessage } from "@/api/errors";
import type { RulebookRead } from "@/api/types";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { gamesQuery } from "@/features/games/api/queries";
import { RULEBOOK_LISTS_KEY } from "@/features/rulebooks/api/queries";
import { showSaveErrors } from "@/lib/forms";

const schema = z.object({ game_id: z.string().min(1, "Choose a game.") });

/**
 * The games a rulebook can move to, with Move and Cancel; Escape cancels too. A move keeps the
 * rulebook's text and chunks, so nothing is parsed again. Once the lists of rulebooks have the
 * move, `onDone` closes the form; it closes on Cancel too.
 */
export function MoveRulebookForm({
  rulebook,
  onDone,
}: {
  rulebook: RulebookRead;
  onDone: () => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const games = useQuery(gamesQuery());
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { game_id: "" } });
  const move = useMutation({
    mutationFn: (gameId: number) =>
      unwrap(
        api.PATCH("/api/rulebooks/{rulebook_id}", {
          params: { path: { rulebook_id: rulebook.id } },
          body: { game_id: gameId },
        }),
      ),
    // A move changes which game's list the rulebook is in, and its place in the library's list
    // (sorted by game), so the lists are fetched again rather than edited here. The form says
    // "Moving…" until the list on screen has the new order; lists not on screen are only marked
    // out of date, and fetch again when next shown.
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: RULEBOOK_LISTS_KEY });
      onDone();
    },
    onError: (error) => showSaveErrors(form, error),
  });

  const onSubmit = form.handleSubmit(({ game_id }) => move.mutate(Number(game_id)));
  const { errors } = form.formState;
  const message =
    errors.game_id?.message ??
    errors.root?.save?.message ??
    (games.isLoadingError ? `Couldn't load your games. ${errorMessage(games.error)}` : undefined);
  const choices = games.data?.filter((game) => game.id !== rulebook.game_id) ?? [];

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-wrap items-start gap-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onDone();
        }
      }}
    >
      {/* Seen, since the form takes the place of the rulebook's name. */}
      <label htmlFor={`${id}-game`} className="self-center text-sm">
        Move <span className="font-medium">{rulebook.filename}</span> to
      </label>
      <NativeSelect
        id={`${id}-game`}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${id}-error` : undefined}
        // The form opens when Move is pressed, so the choices are straight under the keyboard.
        autoFocus
        className="w-full max-w-sm sm:w-64"
        {...form.register("game_id")}
      >
        <NativeSelectOption value="" disabled>
          {games.isPending ? "Loading games…" : "Choose a game"}
        </NativeSelectOption>
        {choices.map((game) => (
          <NativeSelectOption key={game.id} value={String(game.id)}>
            {game.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <Button type="submit" size="sm" disabled={games.data === undefined || move.isPending}>
        {move.isPending ? "Moving…" : "Move"}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onDone}>
        Cancel
      </Button>
      {message && (
        <p id={`${id}-error`} role="alert" className="text-destructive w-full text-sm">
          {message}
        </p>
      )}
    </form>
  );
}
