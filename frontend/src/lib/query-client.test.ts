import { describe, expect, it } from "vitest";
import { ApiError, NetworkError } from "@/api/client";
import { createQueryClient, retryOnceUnlessRefused, STALE_TIME_MS } from "@/lib/query-client";

describe("createQueryClient", () => {
  it("gives every query the retry rule and the stale time", () => {
    expect(createQueryClient().getDefaultOptions().queries).toEqual({
      retry: retryOnceUnlessRefused,
      staleTime: STALE_TIME_MS,
    });
  });
});

describe("retryOnceUnlessRefused", () => {
  it.each([400, 404, 422])(
    "never retries a %i, which the same request would get again",
    (status) => {
      expect(retryOnceUnlessRefused(0, new ApiError(status, { detail: "No." }))).toBe(false);
    },
  );

  it.each([
    ["a server error", new ApiError(500, undefined)],
    ["an unreachable backend", new NetworkError(new TypeError("Failed to fetch"))],
    ["a timeout", new DOMException("The backend didn't answer in time.", "TimeoutError")],
  ])("retries %s once", (_case, error) => {
    expect(retryOnceUnlessRefused(0, error)).toBe(true);
    expect(retryOnceUnlessRefused(1, error)).toBe(false);
  });
});
