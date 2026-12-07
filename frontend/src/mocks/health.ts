import { http, HttpResponse } from "msw";
import type { HealthResponse } from "@/api/types";
import { neverAnswers, url } from "@/mocks/responses";

const health = url("/health");

/** Mock answers for `GET /api/health`, one per state the banner handles. */
export const healthHandlers = {
  ok: http.get(health, () => HttpResponse.json<HealthResponse>({ status: "ok", database: "ok" })),
  degraded: http.get(health, () =>
    HttpResponse.json<HealthResponse>(
      { status: "degraded", database: "unreachable" },
      { status: 503 },
    ),
  ),
  unreachable: http.get(health, () => HttpResponse.error()),
  checking: http.get(health, neverAnswers),
};
