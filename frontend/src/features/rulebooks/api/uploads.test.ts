import { describe, expect, it } from "vitest";
import { ApiError, NetworkError } from "@/api/client";
import { duplicateOf } from "@/features/rulebooks/api/uploads";

// sendRulebook's form is checked where a real browser sends it: the GameRulebooks story
// Uploaded, and the e2e upload. jsdom can't send a file under Vitest 4.

const DUPLICATE = { rulebook_id: 3, game_id: 2, name: "Catan: Seafarers" };

describe("duplicateOf", () => {
  it("reads the rulebook a duplicate's 422 names", () => {
    const error = new ApiError(422, { detail: "already in the library", duplicate_of: DUPLICATE });

    expect(duplicateOf(error)).toEqual(DUPLICATE);
  });

  it("keeps only the fields it knows", () => {
    const error = new ApiError(422, { detail: "", duplicate_of: { ...DUPLICATE, extra: 1 } });

    expect(duplicateOf(error)).toEqual(DUPLICATE);
  });

  it.each([
    ["a 422 for another rule", new ApiError(422, { detail: "the file is not a readable PDF" })],
    ["another status", new ApiError(409, { detail: "", duplicate_of: DUPLICATE })],
    ["a request that got no answer", new NetworkError(new TypeError("Failed to fetch"))],
    [
      "something shaped like a 422 that isn't an ApiError",
      { status: 422, body: { detail: "", duplicate_of: DUPLICATE } },
    ],
    ["a 422 with no body", new ApiError(422, undefined)],
    ["a 422 with a null duplicate", new ApiError(422, { detail: "", duplicate_of: null })],
    [
      "a duplicate with no rulebook id",
      new ApiError(422, { detail: "", duplicate_of: { game_id: 2, name: "Catan: Seafarers" } }),
    ],
    [
      "a duplicate whose rulebook id isn't a number",
      new ApiError(422, { detail: "", duplicate_of: { ...DUPLICATE, rulebook_id: "3" } }),
    ],
    [
      "a duplicate whose game id isn't a number",
      new ApiError(422, { detail: "", duplicate_of: { ...DUPLICATE, game_id: "2" } }),
    ],
    [
      "a duplicate with no name",
      new ApiError(422, { detail: "", duplicate_of: { rulebook_id: 3, game_id: 2 } }),
    ],
    [
      "a duplicate whose name isn't a string",
      new ApiError(422, { detail: "", duplicate_of: { ...DUPLICATE, name: null } }),
    ],
  ])("finds none in %s", (_case, error) => {
    expect(duplicateOf(error)).toBeUndefined();
  });
});
