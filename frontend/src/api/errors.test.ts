import { describe, expect, it } from "vitest";
import { ApiError, NetworkError } from "@/api/client";
import { errorMessage, saveErrors } from "@/api/errors";

/** FastAPI's 422 for a request that fails validation, with these issues. */
function invalid(...issues: { loc: (string | number)[]; msg: string }[]) {
  return new ApiError(422, { detail: issues.map((issue) => ({ ...issue, type: "value_error" })) });
}

describe("errorMessage", () => {
  it.each([
    [
      "the backend's detail",
      new ApiError(404, { detail: "game 9 does not exist" }),
      "game 9 does not exist",
    ],
    [
      "the status, for a body without a detail",
      new ApiError(500, "Internal Server Error"),
      "The backend answered 500.",
    ],
    [
      "the timeout's message",
      new DOMException("The backend didn't answer in time.", "TimeoutError"),
      "The backend didn't answer in time.",
    ],
    [
      "a general message for a cancelled request",
      new DOMException("signal is aborted without reason", "AbortError"),
      "Something went wrong. Try again.",
    ],
    [
      "that the backend can't be reached, for a request with no answer",
      new NetworkError(new TypeError("Failed to fetch")),
      "Can't reach the backend. Check that it's running, then try again.",
    ],
    [
      "a general message for a bug in our own code, though it's a TypeError like a failed fetch",
      new TypeError("Cannot read properties of undefined (reading 'map')"),
      "Something went wrong. Try again.",
    ],
    ["a general message for anything else", new Error("boom"), "Something went wrong. Try again."],
  ])("gives %s", (_case, error, message) => {
    expect(errorMessage(error)).toBe(message);
  });
});

describe("saveErrors", () => {
  it("puts each body field's message on that field, keeping a field's first", () => {
    const error = invalid(
      { loc: ["body", "name"], msg: "String should have at least 1 character" },
      { loc: ["body", "min_players"], msg: "Input should be greater than or equal to 1" },
      { loc: ["body", "name"], msg: "a second message for the name" },
    );

    expect(saveErrors(error)).toEqual({
      fields: {
        name: "String should have at least 1 character",
        min_players: "Input should be greater than or equal to 1",
      },
      form: [],
    });
  });

  it.each([
    ["a nested place, to its top field", ["body", "genres", 0], "genres"],
    ["a merged PATCH body's place, with no body in it", ["max_players"], "max_players"],
  ])("puts the message for %s", (_case, loc, field) => {
    expect(saveErrors(invalid({ loc, msg: "Input should be a valid string" }))).toEqual({
      fields: { [field]: "Input should be a valid string" },
      form: [],
    });
  });

  it.each([
    ["the whole body", ["body"]],
    ["a check across fields", []],
    ["a path parameter", ["path", "game_id"]],
    ["a query parameter", ["query", "players"]],
  ])("puts the message for %s on the form", (_case, loc) => {
    expect(saveErrors(invalid({ loc, msg: "Field required" }))).toEqual({
      fields: {},
      form: ["Field required"],
    });
  });

  it("drops the prefix Pydantic adds to a validator's message", () => {
    const error = invalid({
      loc: [],
      msg: "Value error, max_players must be at least min_players",
    });

    expect(saveErrors(error).form).toEqual(["max_players must be at least min_players"]);
  });

  it.each([
    [
      "a rule violation's message",
      new ApiError(422, { detail: "the base game is itself an expansion" }),
      "the base game is itself an expansion",
    ],
    [
      "another status's message",
      new ApiError(413, { detail: "the PDF is over 50 MB" }),
      "the PDF is over 50 MB",
    ],
    [
      "the status, for a 422 list without places",
      new ApiError(422, { detail: [{ msg: "no place" }] }),
      "The backend answered 422.",
    ],
    [
      "the status, for a 422 list without messages",
      new ApiError(422, { detail: [{ loc: ["body", "name"] }] }),
      "The backend answered 422.",
    ],
    [
      "that the backend can't be reached",
      new NetworkError(new TypeError("Failed to fetch")),
      "Can't reach the backend. Check that it's running, then try again.",
    ],
  ])("gives the form %s", (_case, error, message) => {
    expect(saveErrors(error)).toEqual({ fields: {}, form: [message] });
  });
});
