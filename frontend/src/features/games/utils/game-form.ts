import { z } from "zod";
import type { GameCreate, GameRead } from "@/api/types";

/** A field for a whole number of at least `min`, or empty when it isn't known. */
function wholeNumber(min: number, message = `Enter a whole number of ${min} or more.`) {
  return z
    .string()
    .trim()
    .refine((value) => value === "" || (/^\d+$/.test(value) && Number(value) >= min), message);
}

/** The fields whose maximum can't be less than their minimum, and the message when it is. */
const RANGES = [
  ["min_players", "max_players", "Can't be fewer than the fewest players."],
  ["min_play_time_minutes", "max_play_time_minutes", "Can't be shorter than the shortest time."],
] as const;

/**
 * The game form's rules, the backend's own: it strips whitespace, wants a name of 1 to 200
 * characters, counts of at least 1, an age of at least 0, and each range's end at least its start.
 * A year is a whole number too. Numbers are kept as the text typed; an empty field means not known.
 */
export const gameFormSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name.").max(200, "Keep the name to 200 characters."),
    description: z.string().trim(),
    is_expansion: z.boolean(),
    /** The base game's id, or empty when it isn't in the library. */
    base_game_id: z.string(),
    min_players: wholeNumber(1),
    max_players: wholeNumber(1),
    min_age: wholeNumber(0),
    min_play_time_minutes: wholeNumber(1),
    max_play_time_minutes: wholeNumber(1),
    year: wholeNumber(1, "Enter a year, like 1995."),
    genres: z.array(z.string()),
    publisher: z.string().trim().max(200, "Keep the publisher to 200 characters."),
  })
  .superRefine((values, context) => {
    for (const [min, max, message] of RANGES) {
      // Only when both are numbers: a field that isn't has its own message.
      if (values[min] !== "" && values[max] !== "" && Number(values[max]) < Number(values[min])) {
        context.addIssue({ code: "custom", path: [max], message });
      }
    }
  });

export type GameFormValues = z.infer<typeof gameFormSchema>;

/** A new game's form: every field empty. */
export const EMPTY_GAME_VALUES: GameFormValues = {
  name: "",
  description: "",
  is_expansion: false,
  base_game_id: "",
  min_players: "",
  max_players: "",
  min_age: "",
  min_play_time_minutes: "",
  max_play_time_minutes: "",
  year: "",
  genres: [],
  publisher: "",
};

/** A field's text for a value that may not be known. */
function text(value: string | number | null | undefined): string {
  return String(value ?? "");
}

/** A game's form, filled in from the game. */
export function valuesFromGame(game: GameRead): GameFormValues {
  return {
    name: game.name,
    description: text(game.description),
    is_expansion: game.is_expansion,
    base_game_id: text(game.base_game_id),
    min_players: text(game.min_players),
    max_players: text(game.max_players),
    min_age: text(game.min_age),
    min_play_time_minutes: text(game.min_play_time_minutes),
    max_play_time_minutes: text(game.max_play_time_minutes),
    year: text(game.year),
    genres: game.genres,
    publisher: text(game.publisher),
  };
}

function numberOrNull(value: string): number | null {
  return value === "" ? null : Number(value);
}

function textOrNull(value: string): string | null {
  return value === "" ? null : value;
}

/**
 * The game to send, from a form the schema has checked: empty fields become null, and the base game
 * is sent only for an expansion. Every field is sent, so the body suits a create and an edit.
 */
export function bodyFromValues(values: GameFormValues): GameCreate {
  return {
    name: values.name,
    description: textOrNull(values.description),
    is_expansion: values.is_expansion,
    base_game_id: values.is_expansion ? numberOrNull(values.base_game_id) : null,
    min_players: numberOrNull(values.min_players),
    max_players: numberOrNull(values.max_players),
    min_age: numberOrNull(values.min_age),
    min_play_time_minutes: numberOrNull(values.min_play_time_minutes),
    max_play_time_minutes: numberOrNull(values.max_play_time_minutes),
    year: numberOrNull(values.year),
    genres: values.genres,
    publisher: textOrNull(values.publisher),
  };
}

/** A genre as the backend stores it: trimmed and lowercased. */
export function normalizeGenre(genre: string): string {
  return genre.trim().toLowerCase();
}

/** Every genre in the library, once each, in alphabetical order. */
export function libraryGenres(games: GameRead[]): string[] {
  return [...new Set(games.flatMap((game) => game.genres))].sort();
}

/** The games an expansion can belong to: base games, other than the game itself. */
export function baseGameChoices(games: GameRead[], gameId?: number): GameRead[] {
  return games.filter((game) => !game.is_expansion && game.id !== gameId);
}
