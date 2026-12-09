import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { API_URL, ApiError } from "@/api/client";
import { healthQuery } from "@/features/health/api/queries";
import { createTestQueryClient } from "@/lib/query-client";
import { healthHandlers } from "@/mocks/health";
import { server } from "@/mocks/server";

function fetchHealth() {
  return createTestQueryClient().fetchQuery(healthQuery());
}

describe("healthQuery", () => {
  it("answers with the backend's health while all is up", async () => {
    expect(await fetchHealth()).toMatchObject({ status: "ok" });
  });

  it("answers with the degraded health the backend's 503 carries", async () => {
    server.use(healthHandlers.degraded);

    expect(await fetchHealth()).toMatchObject({ status: "degraded" });
  });

  it.each([
    ["fails", () => new HttpResponse("Internal Server Error", { status: 500 }), 500],
    [
      "is behind a proxy answering 503 in plain text",
      () => new HttpResponse("Service Unavailable", { status: 503 }),
      503,
    ],
    [
      "answers 503 without its health body",
      () => HttpResponse.json({ detail: "Service Unavailable" }, { status: 503 }),
      503,
    ],
    [
      "is behind a proxy answering 503 in JSON with a status of its own",
      () => HttpResponse.json({ status: 503, error: "Service Unavailable" }, { status: 503 }),
      503,
    ],
  ])("throws an ApiError when the backend %s", async (_case, resolver, status) => {
    server.use(http.get(`${API_URL}/api/health`, resolver));

    const error = await fetchHealth().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toHaveProperty("status", status);
  });
});
