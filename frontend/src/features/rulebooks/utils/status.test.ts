import { describe, expect, it } from "vitest";
import type { RulebookRead } from "@/api/types";
import {
  emptyPagesWarning,
  INGEST_POLL_MS,
  isIngesting,
  pollWhileIngesting,
} from "@/features/rulebooks/utils/status";
import { rulebooks } from "@/mocks/fixtures";

function rulebook(fields: Partial<RulebookRead>): RulebookRead {
  return { ...rulebooks[0], ...fields };
}

describe("isIngesting", () => {
  it.each([
    ["uploaded", true],
    ["processing", true],
    ["ready", false],
    ["failed", false],
  ] as const)("says a rulebook %s is being ingested: %s", (status, expected) => {
    expect(isIngesting(rulebook({ status }))).toBe(expected);
  });
});

describe("pollWhileIngesting", () => {
  function poll(data?: RulebookRead[]) {
    return pollWhileIngesting({ state: { data } });
  }

  it("asks again every few seconds while any rulebook is being ingested", () => {
    expect(poll([rulebook({ status: "ready" }), rulebook({ status: "processing" })])).toBe(
      INGEST_POLL_MS,
    );
  });

  it("stops once every rulebook is ready or failed", () => {
    expect(poll([rulebook({ status: "ready" }), rulebook({ status: "failed" })])).toBe(false);
  });

  it("doesn't ask again before the list has loaded, or for an empty one", () => {
    expect(poll(undefined)).toBe(false);
    expect(poll([])).toBe(false);
  });
});

describe("emptyPagesWarning", () => {
  it.each([
    [[8], "No text was kept on page 8."],
    [[3, 8], "No text was kept on pages 3 and 8."],
    [[1, 3, 8], "No text was kept on pages 1, 3 and 8."],
  ])("names the pages %j", (emptyPages, expected) => {
    const ready = rulebook({
      status: "ready",
      parse_report: { chunk_count: 9, empty_pages: emptyPages },
    });

    expect(emptyPagesWarning(ready)).toBe(expected);
  });

  it("gives nothing when every page kept some text", () => {
    const ready = rulebook({ status: "ready", parse_report: { chunk_count: 9, empty_pages: [] } });

    expect(emptyPagesWarning(ready)).toBeNull();
  });

  it("gives nothing for a rulebook without a parse report yet", () => {
    expect(emptyPagesWarning(rulebook({ parse_report: null }))).toBeNull();
  });
});
