import { describe, expect, it } from "vitest";
import type { RulebookRead } from "@/api/types";
import {
  emptyPagesWarning,
  INGEST_POLL_MS,
  isIngesting,
  pollWhileIngesting,
  unreadPagesWarning,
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
    ["incomplete", false],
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

  it("stops once no rulebook is being ingested", () => {
    expect(
      poll([
        rulebook({ status: "ready" }),
        rulebook({ status: "incomplete" }),
        rulebook({ status: "failed" }),
      ]),
    ).toBe(false);
  });

  it("doesn't ask again before the list has loaded, or for an empty one", () => {
    expect(poll(undefined)).toBe(false);
    expect(poll([])).toBe(false);
  });
});

describe("emptyPagesWarning", () => {
  it.each([
    [[8], "No text was kept on page 8."],
    [[1, 3, 4, 5], "No text was kept on pages 1 and 3 to 5."],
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

describe("unreadPagesWarning", () => {
  it.each([
    [3, 8, "3 of 8 pages aren't read yet, so it can't be searched."],
    [1, 8, "1 of 8 pages isn't read yet, so it can't be searched."],
    [1, 1, "1 of 1 page isn't read yet, so it can't be searched."],
  ])("counts %i unread of %i pages", (count, pageCount, expected) => {
    const incomplete = rulebook({
      status: "incomplete",
      page_count: pageCount,
      unread_page_count: count,
    });

    expect(unreadPagesWarning(incomplete)).toBe(expected);
  });

  it.each(["uploaded", "processing", "ready", "failed"] as const)(
    "gives nothing for a rulebook %s",
    (status) => {
      // Pages left by Parse again, while the model reads them.
      expect(unreadPagesWarning(rulebook({ status, unread_page_count: 3 }))).toBeNull();
    },
  );
});
