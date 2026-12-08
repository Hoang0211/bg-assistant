import createClient, { type Client } from "openapi-fetch";
import type { paths } from "@/api/schema";

export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** How long the backend has to start answering. A streamed body, like a chat reply, may run longer. */
export const REQUEST_TIMEOUT_MS = 10_000;

/**
 * A request that got no answer at all: the backend isn't running, or the connection failed. fetch
 * reports this as a plain TypeError, like a bug in our own code, so the client labels it.
 */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super("Can't reach the backend. Check that it's running, then try again.", { cause });
    this.name = "NetworkError";
  }
}

async function fetchWithTimeout(request: Request): Promise<Response> {
  const timeout = new AbortController();
  const timer = setTimeout(
    () => timeout.abort(new DOMException("The backend didn't answer in time.", "TimeoutError")),
    REQUEST_TIMEOUT_MS,
  );
  try {
    // Look up fetch on every call, so test tools that replace it (MSW in Node) are picked up.
    return await globalThis.fetch(request, {
      signal: AbortSignal.any([request.signal, timeout.signal]),
    });
  } catch (error) {
    // The timeout and the caller's cancel reject with their own reason, which stays as it is.
    if (timeout.signal.aborted || request.signal.aborted) {
      throw error;
    }
    throw new NetworkError(error);
  } finally {
    // The answer has started: the body may stream for as long as it needs.
    clearTimeout(timer);
  }
}

/** A typed client for the backend API at `baseUrl`; paths and responses come from the generated schema. */
export function createApiClient(baseUrl: string): Client<paths> {
  return createClient<paths>({ baseUrl, fetch: fetchWithTimeout });
}

/** The client for code running in the browser. */
export const api = createApiClient(API_URL);

/** A response the backend sent with an error status, and its parsed body. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    const detail = typeof body === "object" && body !== null && "detail" in body && body.detail;
    super(typeof detail === "string" ? detail : `The backend answered ${status}.`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/** The data of a successful response; an error response throws an `ApiError`. */
export async function unwrap<Data>(
  request: Promise<{ data?: Data; error?: unknown; response: Response }>,
): Promise<Data> {
  const { data, error, response } = await request;
  if (!response.ok) {
    throw new ApiError(response.status, error);
  }
  return data as Data;
}
