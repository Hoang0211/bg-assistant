import { delay, HttpResponse } from "msw";
import { API_URL } from "@/api/client";

/** A backend URL for a mock handler, e.g. `url("/games/:gameId")`. */
export function url(path: string): string {
  return `${API_URL}/api${path}`;
}

/** A resolver that never answers, so the UI's loading state stays on screen. */
export async function neverAnswers(): Promise<never> {
  await delay("infinite");
  throw new Error("unreachable");
}

/** The backend's 404 for a missing game, rulebook or conversation. */
export function notFound(detail: string) {
  return HttpResponse.json({ detail }, { status: 404 });
}

/** The backend's 422 for a broken library rule: one message, sometimes with more fields. */
export function ruleViolation(detail: string, extra: Record<string, unknown> = {}) {
  return HttpResponse.json({ detail, ...extra }, { status: 422 });
}

/** FastAPI's 422 for a body that fails validation: a list of errors, each with where it is. */
export function invalidBody(field: string, msg: string, type: string) {
  return HttpResponse.json({ detail: [{ loc: ["body", field], msg, type }] }, { status: 422 });
}

/** A 204 with no body, as every delete answers. */
export function noContent() {
  return new HttpResponse(null, { status: 204 });
}
