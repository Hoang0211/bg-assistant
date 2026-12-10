import type { GameRead } from "@/api/types";

/** The facts a game's line shows, which a recommendation's game card has too. */
type GameFacts = Pick<
  GameRead,
  "min_players" | "max_players" | "min_play_time_minutes" | "max_play_time_minutes" | "min_age"
>;

/** A range for a fact line, e.g. "3–4", "2", "2+" or "up to 4"; null when both ends are unknown. */
function range(min: number | null | undefined, max: number | null | undefined): string | null {
  if (min != null && max != null) {
    return min === max ? `${min}` : `${min}–${max}`;
  }
  if (min != null) {
    return `${min}+`;
  }
  if (max != null) {
    return `up to ${max}`;
  }
  return null;
}

/** "3–4 players", "1 player" or null when the counts are unknown. */
export function formatPlayers(game: GameFacts): string | null {
  const players = range(game.min_players, game.max_players);
  if (players === null) {
    return null;
  }
  return players === "1" ? "1 player" : `${players} players`;
}

/** "60–120 min", "45 min" or null when the play time is unknown. */
export function formatPlayTime(game: GameFacts): string | null {
  const minutes = range(game.min_play_time_minutes, game.max_play_time_minutes);
  return minutes === null ? null : `${minutes} min`;
}

/** "Age 10+" or null when the minimum age is unknown. */
export function formatAge(game: GameFacts): string | null {
  return game.min_age == null ? null : `Age ${game.min_age}+`;
}

/** A game's known players, play time and age, as one line: "3–4 players · 60–120 min · Age 10+". */
export function formatFacts(game: GameFacts): string {
  return [formatPlayers(game), formatPlayTime(game), formatAge(game)].filter(Boolean).join(" · ");
}

/** "Published by Kosmos in 1995", with either part alone, or null when both are unknown. */
export function formatPublished(game: GameRead): string | null {
  const by = game.publisher ? ` by ${game.publisher}` : "";
  const year = game.year == null ? "" : ` in ${game.year}`;
  return by || year ? `Published${by}${year}` : null;
}
