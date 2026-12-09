import { describe, expect, it, vi } from "vitest";
import { idOrNotFound, parsePositiveInt } from "@/lib/route-id";

// Next's notFound() stops rendering by throwing; this one throws something a test can see.
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

describe("parsePositiveInt", () => {
  it("reads a whole number from 1", () => {
    expect(parsePositiveInt("12")).toBe(12);
  });

  it.each(["abc", "0", "007", "1.5", "-1", "1e3", " 1", ""])(
    "reads nothing from %j, so one number has one URL",
    (text) => {
      expect(parsePositiveInt(text)).toBeNull();
    },
  );

  it("reads nothing when there's no text", () => {
    expect(parsePositiveInt(null)).toBeNull();
  });
});

// Which ids are read is in parsePositiveInt's tests.
describe("idOrNotFound", () => {
  it("reads an id", () => {
    expect(idOrNotFound("12")).toBe(12);
  });

  it("shows the not-found page for an id that can't be a row's", () => {
    expect(() => idOrNotFound("abc")).toThrow("not found");
  });
});
