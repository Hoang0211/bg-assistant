"use client";

import { useQuery, type Query } from "@tanstack/react-query";
import { DatabaseZap, ServerOff } from "lucide-react";
import { API_URL, api, ApiError } from "@/api/client";
import type { HealthResponse } from "@/api/types";

/** How often to check while everything is up: a problem shows within this long. */
export const HEALTHY_POLL_MS = 30_000;
/** How often to check while something is down, so the banner goes soon after it's fixed. */
export const FAILING_POLL_MS = 5_000;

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

function pollInterval(query: Query<HealthResponse, Error>): number {
  const { status, data } = query.state;
  // After a failed check, data still holds the last good answer, so the status comes first.
  return status === "success" && data?.status === "ok" ? HEALTHY_POLL_MS : FAILING_POLL_MS;
}

/** A banner under the header when the backend or its database is down; nothing while all is well. */
export function HealthBanner() {
  const { data, isError } = useQuery({
    queryKey: ["health"],
    queryFn: fetchHealth,
    refetchInterval: pollInterval,
    // Polling is the retry: a failed check shows the banner at once, and the next poll tries again.
    retry: false,
  });

  if (!isError && data?.status !== "degraded") {
    return null;
  }

  const { Icon, message } = isError
    ? {
        Icon: ServerOff,
        message: `The backend at ${API_URL} isn't responding. Nothing can load until it's back.`,
      }
    : {
        Icon: DatabaseZap,
        message: "The backend can't reach the database. Nothing can load until it's back.",
      };

  return (
    <div role="alert" aria-label="Connection problem" className="border-b bg-red-50 text-red-950">
      <p className="mx-auto flex max-w-5xl items-center gap-2 px-4 py-2 text-sm">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {message}
      </p>
    </div>
  );
}
