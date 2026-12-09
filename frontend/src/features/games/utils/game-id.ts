import { notFound } from "next/navigation";

/** The game id in a route's `[id]`, or the not-found page for one that can't be a game's. */
export function gameIdOrNotFound(id: string): number {
  if (!/^[1-9]\d*$/.test(id)) {
    notFound();
  }
  return Number(id);
}
