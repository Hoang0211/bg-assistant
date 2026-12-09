import { queryOptions } from "@tanstack/react-query";
import { api, ApiError } from "@/api/client";
import type { HealthResponse } from "@/api/types";

/**
 * Whether a 503's body is the backend's degraded health answer, not something else in the way,
 * such as a proxy's text or its own JSON, which may also have a `status`.
 */
function isDegradedHealth(body: unknown): body is HealthResponse {
  return (
    typeof body === "object" && body !== null && "status" in body && body.status === "degraded"
  );
}

/**
 * The backend's health. Its 503 still carries the health body, with the database marked
 * unreachable; any other 503 means the backend isn't answering.
 */
async function fetchHealth(): Promise<HealthResponse> {
  const { data, error, response } = await api.GET("/api/health");
  if (data) {
    return data;
  }
  if (response.status === 503 && isDegradedHealth(error)) {
    return error;
  }
  throw new ApiError(response.status, error);
}

/** The backend's and its database's health: a degraded answer is data, not an error. */
export function healthQuery() {
  return queryOptions({ queryKey: ["health"] as const, queryFn: fetchHealth });
}
