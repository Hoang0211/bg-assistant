import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/api/client";

/** How long fetched data counts as fresh. The data changes only through this app, whose writes refetch it. */
export const STALE_TIME_MS = 30_000;

/**
 * Retry a failed query once, unless the backend refused it (a 4xx): asking again gets the same answer.
 * `failureCount` counts the failed tries before this one, so it is 0 on the first failure.
 */
export function retryOnceUnlessRefused(failureCount: number, error: Error): boolean {
  if (error instanceof ApiError && error.status < 500) {
    return false;
  }
  return failureCount < 1;
}

/** The app's query client. Mutations keep TanStack's default of no retries, so a write never runs twice. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: STALE_TIME_MS, retry: retryOnceUnlessRefused } },
  });
}

/** A query client for stories and tests: no retries, so an error state shows on the first failure. */
export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: STALE_TIME_MS, retry: false } },
  });
}
