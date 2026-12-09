import { describe, expect, it } from "vitest";
import type { GameRead } from "@/api/types";
import {
  formatAge,
  formatFacts,
  formatPlayTime,
  formatPlayers,
  formatPublished,
} from "@/features/games/utils/format";
import { games } from "@/mocks/fixtures";

function game(fields: Partial<GameRead>): GameRead {
  return { ...games[0], ...fields };
}

describe("formatPlayers", () => {
  it.each([
    [3, 4, "3–4 players"],
    [2, 2, "2 players"],
    [1, 1, "1 player"],
    [1, 4, "1–4 players"],
    [2, null, "2+ players"],
    [null, 4, "up to 4 players"],
    [null, null, null],
  ])("gives %s to %s players as %s", (min, max, expected) => {
    expect(formatPlayers(game({ min_players: min, max_players: max }))).toBe(expected);
  });
});

describe("formatPlayTime", () => {
  it.each([
    [60, 120, "60–120 min"],
    [45, 45, "45 min"],
    [30, null, "30+ min"],
    [null, 90, "up to 90 min"],
    [null, null, null],
  ])("gives %s to %s minutes as %s", (min, max, expected) => {
    expect(formatPlayTime(game({ min_play_time_minutes: min, max_play_time_minutes: max }))).toBe(
      expected,
    );
  });
});

describe("formatAge", () => {
  it("gives the minimum age", () => {
    expect(formatAge(game({ min_age: 10 }))).toBe("Age 10+");
  });

  it("gives an age of 0, for a game with no minimum", () => {
    expect(formatAge(game({ min_age: 0 }))).toBe("Age 0+");
  });

  it("gives nothing for an unknown age", () => {
    expect(formatAge(game({ min_age: null }))).toBeNull();
  });
});

describe("formatFacts", () => {
  it("joins the known facts in one line", () => {
    expect(formatFacts(games[1])).toBe("3–4 players · 60–120 min · Age 10+");
  });

  it("leaves out the unknown ones", () => {
    expect(formatFacts(game({ min_players: null, max_players: null, min_age: null }))).toBe(
      "30–45 min",
    );
  });

  it("gives an empty line when nothing is known", () => {
    expect(
      formatFacts(
        game({
          min_players: null,
          max_players: null,
          min_play_time_minutes: null,
          max_play_time_minutes: null,
          min_age: null,
        }),
      ),
    ).toBe("");
  });
});

describe("formatPublished", () => {
  it.each([
    ["Kosmos", 1995, "Published by Kosmos in 1995"],
    ["Kosmos", null, "Published by Kosmos"],
    [null, 1995, "Published in 1995"],
    [null, null, null],
  ])("gives publisher %s and year %s as %s", (publisher, year, expected) => {
    expect(formatPublished(game({ publisher, year }))).toBe(expected);
  });
});
