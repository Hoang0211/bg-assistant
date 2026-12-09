import { describe, expect, it } from "vitest";
import {
  baseGameChoices,
  bodyFromValues,
  EMPTY_GAME_VALUES,
  gameFormSchema,
  libraryGenres,
  normalizeGenre,
  valuesFromGame,
  type GameFormValues,
} from "@/features/games/utils/game-form";
import { games } from "@/mocks/fixtures";

const CATAN = games.find((game) => game.name === "Catan")!;
const SEAFARERS = games.find((game) => game.name === "Catan: Seafarers")!;

function form(changes: Partial<GameFormValues>): GameFormValues {
  return { ...EMPTY_GAME_VALUES, name: "Azul", ...changes };
}

/** Each field the schema refuses, with its message. */
function problems(values: GameFormValues) {
  const result = gameFormSchema.safeParse(values);
  return result.success
    ? {}
    : Object.fromEntries(result.error.issues.map((issue) => [issue.path[0], issue.message]));
}

describe("gameFormSchema", () => {
  it("takes a game with only a name, and trims what's typed", () => {
    const result = gameFormSchema.parse(
      form({ name: "  Azul ", publisher: " Plan B ", year: " 2017" }),
    );

    expect(result).toMatchObject({ name: "Azul", publisher: "Plan B", year: "2017" });
  });

  it.each([
    ["", "Enter a name."],
    ["   ", "Enter a name."],
    ["x".repeat(201), "Keep the name to 200 characters."],
  ])("refuses the name %j", (name, message) => {
    expect(problems(form({ name }))).toEqual({ name: message });
  });

  it("takes a name of 200 characters", () => {
    expect(problems(form({ name: "x".repeat(200) }))).toEqual({});
  });

  it("refuses a publisher over 200 characters, and takes one of 200", () => {
    expect(problems(form({ publisher: "x".repeat(201) }))).toEqual({
      publisher: "Keep the publisher to 200 characters.",
    });
    expect(problems(form({ publisher: "x".repeat(200) }))).toEqual({});
  });

  it.each([
    "min_players",
    "max_players",
    "min_play_time_minutes",
    "max_play_time_minutes",
  ] as const)("wants %s to be a whole number of 1 or more", (field) => {
    for (const value of ["0", "-1", "1.5", "two", "1e3"]) {
      expect(problems(form({ [field]: value }))).toEqual({
        [field]: "Enter a whole number of 1 or more.",
      });
    }
    expect(problems(form({ [field]: "1" }))).toEqual({});
  });

  it("takes an age of 0, but not a negative one", () => {
    expect(problems(form({ min_age: "0" }))).toEqual({});
    expect(problems(form({ min_age: "-1" }))).toEqual({
      min_age: "Enter a whole number of 0 or more.",
    });
  });

  it("wants a year as a whole number", () => {
    expect(problems(form({ year: "1995" }))).toEqual({});
    for (const year of ["'95", "0"]) {
      expect(problems(form({ year }))).toEqual({ year: "Enter a year, like 1995." });
    }
  });

  it.each([
    ["min_players", "max_players", "Can't be fewer than the fewest players."],
    ["min_play_time_minutes", "max_play_time_minutes", "Can't be shorter than the shortest time."],
  ] as const)("wants %s to be at most %s, numerically", (min, max, message) => {
    expect(problems(form({ [min]: "3", [max]: "2" }))).toEqual({ [max]: message });
    // Compared as numbers: as text, "10" would come before "9".
    expect(problems(form({ [min]: "9", [max]: "10" }))).toEqual({});
    expect(problems(form({ [min]: "4", [max]: "4" }))).toEqual({});
  });

  it("compares a range only when both ends are numbers", () => {
    expect(problems(form({ min_players: "3" }))).toEqual({});
    expect(problems(form({ min_players: "3", max_players: "x" }))).toEqual({
      max_players: "Enter a whole number of 1 or more.",
    });
  });
});

describe("valuesFromGame and bodyFromValues", () => {
  it("fill the form from a game, and send the same game back", () => {
    const values = valuesFromGame(CATAN);

    expect(values).toMatchObject({ min_players: "3", year: "1995", base_game_id: "" });
    // Every field of the game but those the backend sets.
    const sent = Object.fromEntries(
      Object.entries(CATAN).filter(
        ([field]) => !["id", "created_at", "updated_at"].includes(field),
      ),
    );
    expect(bodyFromValues(values)).toEqual(sent);
  });

  it("send an expansion's base game as its id", () => {
    expect(bodyFromValues(valuesFromGame(SEAFARERS))).toMatchObject({
      is_expansion: true,
      base_game_id: 1,
    });
  });

  it("send empty fields as null", () => {
    expect(bodyFromValues(form({}))).toEqual({
      name: "Azul",
      description: null,
      is_expansion: false,
      base_game_id: null,
      min_players: null,
      max_players: null,
      min_age: null,
      min_play_time_minutes: null,
      max_play_time_minutes: null,
      year: null,
      genres: [],
      publisher: null,
    });
  });

  it("send an expansion whose base game isn't in the library with none", () => {
    expect(bodyFromValues(form({ is_expansion: true }))).toMatchObject({
      is_expansion: true,
      base_game_id: null,
    });
  });

  it("leave out a base game chosen before the game stopped being an expansion", () => {
    expect(bodyFromValues(form({ is_expansion: false, base_game_id: "1" }))).toMatchObject({
      is_expansion: false,
      base_game_id: null,
    });
  });
});

describe("normalizeGenre", () => {
  it("trims and lowercases a genre, as the backend stores it", () => {
    expect(normalizeGenre("  Deck Building ")).toBe("deck building");
  });
});

describe("libraryGenres", () => {
  it("lists each genre in the library once, alphabetically", () => {
    expect(libraryGenres(games)).toEqual([
      "abstract",
      "cooperative",
      "family",
      "strategy",
      "trading",
    ]);
  });
});

describe("baseGameChoices", () => {
  it("offers base games only", () => {
    expect(baseGameChoices(games).map((game) => game.name)).toEqual(["Azul", "Catan", "Pandemic"]);
  });

  it("leaves out the game being edited", () => {
    expect(baseGameChoices(games, CATAN.id).map((game) => game.name)).toEqual(["Azul", "Pandemic"]);
  });
});
