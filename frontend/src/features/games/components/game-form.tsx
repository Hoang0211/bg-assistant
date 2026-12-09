"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { useId, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import type { GameCreate, GameRead } from "@/api/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { GenresInput } from "@/features/games/components/genres-input";
import {
  baseGameChoices,
  bodyFromValues,
  gameFormSchema,
  libraryGenres,
  type GameFormValues,
} from "@/features/games/utils/game-form";
import { showSaveErrors } from "@/lib/forms";

/** A field's label, its control, and its hint or error under it. */
function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A game's details as a form, checked against the backend's rules before `save` is called with
 * the game to send. A failed save shows the backend's messages, each under its field when it has
 * one. `extra` goes after the fields, before the buttons. When editing, `gameId` keeps the game out
 * of its own base-game choices, and `hasExpansions` stops it from becoming an expansion.
 */
export function GameForm({
  defaultValues,
  library,
  save,
  submitLabel,
  cancelHref,
  gameId,
  hasExpansions = false,
  extra,
}: {
  defaultValues: GameFormValues;
  /** Every game, for the base-game choices and the genre suggestions. */
  library: GameRead[];
  save: (game: GameCreate) => Promise<unknown>;
  submitLabel: string;
  cancelHref: string;
  gameId?: number;
  hasExpansions?: boolean;
  extra?: ReactNode;
}) {
  const id = useId();
  const form = useForm({ resolver: zodResolver(gameFormSchema), defaultValues });
  const { errors, isSubmitting } = form.formState;
  const isExpansion = useWatch({ control: form.control, name: "is_expansion" });

  function fieldId(name: keyof GameFormValues) {
    return `${id}-${name}`;
  }
  function error(name: keyof GameFormValues) {
    return errors[name]?.message;
  }
  /** A field's id, and the attributes that tie it to its error, or else its hint if it has one. */
  function control(name: keyof GameFormValues, hasHint = false) {
    let describedBy;
    if (error(name)) {
      describedBy = `${fieldId(name)}-error`;
    } else if (hasHint) {
      describedBy = `${fieldId(name)}-hint`;
    }
    return {
      id: fieldId(name),
      "aria-invalid": error(name) ? true : undefined,
      "aria-describedby": describedBy,
    };
  }

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await save(bodyFromValues(values));
    } catch (failure) {
      showSaveErrors(form, failure);
    }
  });

  const numberFields = [
    ["min_players", "Fewest players"],
    ["max_players", "Most players"],
    ["min_play_time_minutes", "Shortest play time (minutes)"],
    ["max_play_time_minutes", "Longest play time (minutes)"],
    ["min_age", "Minimum age"],
    ["year", "Year published"],
  ] as const;

  return (
    <form onSubmit={onSubmit} noValidate className="max-w-2xl space-y-6">
      {errors.root?.save && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Couldn&apos;t save the game</AlertTitle>
          <AlertDescription>{errors.root.save.message}</AlertDescription>
        </Alert>
      )}

      <Field id={fieldId("name")} label="Name" error={error("name")}>
        <Input {...control("name")} autoComplete="off" {...form.register("name")} />
      </Field>

      <Field id={fieldId("description")} label="Description" error={error("description")}>
        <Textarea {...control("description")} rows={3} {...form.register("description")} />
      </Field>

      <div className="space-y-3">
        <Controller
          control={form.control}
          name="is_expansion"
          render={({ field }) => (
            <Label>
              <Checkbox
                checked={field.value}
                onCheckedChange={field.onChange}
                disabled={hasExpansions}
                aria-describedby={hasExpansions ? `${fieldId("is_expansion")}-hint` : undefined}
              />
              This is an expansion
            </Label>
          )}
        />
        {hasExpansions && (
          <p id={`${fieldId("is_expansion")}-hint`} className="text-muted-foreground text-sm">
            It has expansions, so it can&apos;t be one.
          </p>
        )}
        {isExpansion && (
          <Field
            id={fieldId("base_game_id")}
            label="Base game"
            hint="Choose “Not in your library” if you haven't added its base game."
            error={error("base_game_id")}
          >
            <NativeSelect
              {...control("base_game_id", true)}
              className="w-full sm:w-80"
              {...form.register("base_game_id")}
            >
              <NativeSelectOption value="">Not in your library</NativeSelectOption>
              {baseGameChoices(library, gameId).map((game) => (
                <NativeSelectOption key={game.id} value={String(game.id)}>
                  {game.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {numberFields.map(([name, label]) => (
          <Field key={name} id={fieldId(name)} label={label} error={error(name)}>
            <Input {...control(name)} inputMode="numeric" {...form.register(name)} />
          </Field>
        ))}
      </div>

      <Field
        id={fieldId("genres")}
        label="Genres"
        hint="Press Enter after each genre."
        error={error("genres")}
      >
        <Controller
          control={form.control}
          name="genres"
          render={({ field }) => (
            <GenresInput
              {...control("genres", true)}
              value={field.value}
              onChange={field.onChange}
              suggestions={libraryGenres(library)}
            />
          )}
        />
      </Field>

      <Field id={fieldId("publisher")} label="Publisher" error={error("publisher")}>
        <Input {...control("publisher")} {...form.register("publisher")} />
      </Field>

      {extra}

      <div className="flex gap-2">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : submitLabel}
        </Button>
        <Link href={cancelHref} className={buttonVariants({ variant: "ghost" })}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
