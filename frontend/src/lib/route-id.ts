import { notFound } from "next/navigation";

/**
 * The number in a URL's text, like a route's `[id]` or a `?page=`: a whole number from 1,
 * written without a sign, leading zeros, an exponent or spaces. Anything else is null, so one
 * number has one URL.
 */
export function parsePositiveInt(text: string | null): number | null {
  return text !== null && /^[1-9]\d*$/.test(text) ? Number(text) : null;
}

/** The id in a route's `[id]`, or the not-found page for one that can't be a row's id. */
export function idOrNotFound(id: string): number {
  const parsed = parsePositiveInt(id);
  if (parsed === null) {
    notFound();
  }
  return parsed;
}
