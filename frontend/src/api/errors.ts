import { ApiError, NetworkError } from "@/api/client";
import type { ValidationError } from "@/api/types";

/** A failed request's messages, as a form shows them: one per field, and the rest for the form. */
export type SaveErrors = { fields: Record<string, string>; form: string[] };

/** A message for any failed request: the backend's own, or what went wrong on the way to it. */
export function errorMessage(error: unknown): string {
  if (
    error instanceof ApiError ||
    error instanceof NetworkError ||
    (error instanceof DOMException && error.name === "TimeoutError")
  ) {
    return error.message;
  }
  // Anything else, such as a bug in our own code, has no message meant for the user.
  return "Something went wrong. Try again.";
}

/** Whether a 422's detail is FastAPI's list of validation errors, each with its place. */
function isValidationList(detail: unknown): detail is ValidationError[] {
  return (
    Array.isArray(detail) &&
    detail.every(
      (issue) =>
        typeof issue === "object" &&
        issue !== null &&
        Array.isArray(issue.loc) &&
        typeof issue.msg === "string",
    )
  );
}

/**
 * A failed request's messages, split for a form. FastAPI's 422 lists an error per place: a body
 * field's goes to that field (a nested place, like one genre, to its top field), and one for the
 * whole body, a path or a query goes to the form. Any other error, such as a rule violation's
 * `{"detail": "message"}`, is one message for the form.
 */
export function saveErrors(error: unknown): SaveErrors {
  const body = error instanceof ApiError ? error.body : undefined;
  const detail =
    typeof body === "object" && body !== null && "detail" in body ? body.detail : undefined;
  if (!isValidationList(detail)) {
    return { fields: {}, form: [errorMessage(error)] };
  }

  const errors: SaveErrors = { fields: {}, form: [] };
  for (const { loc, msg } of detail) {
    // Pydantic starts a message from a validator with this; the rest is the validator's own.
    const message = msg.replace(/^Value error, /, "");
    // A request body's places start with "body"; a merged PATCH body's are the model's own.
    const [field] = loc[0] === "body" ? loc.slice(1) : loc;
    if (typeof field === "string" && field !== "path" && field !== "query") {
      errors.fields[field] ??= message;
    } else {
      errors.form.push(message);
    }
  }
  return errors;
}
