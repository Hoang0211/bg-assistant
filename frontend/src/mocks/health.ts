import { http, HttpResponse } from "msw";
import type { HealthResponse } from "@/api/types";
import { neverResponds, staysLoading, url } from "@/mocks/responses";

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
  /** The first check stays unanswered: the banner shows nothing for as long as it lasts. */
  checking: http.get(health, staysLoading()),
  /** The backend never starts answering, so the client gives up after its timeout. */
  timesOut: http.get(health, neverResponds()),
};
