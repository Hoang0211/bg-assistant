import type { Lookup } from "@/features/chat/utils/reply";

/** What a lookup is doing, for the line shown while the reply is written. */
export function lookupText({ name, args }: Lookup): string {
  const query = typeof args.query === "string" ? args.query : null;
  switch (name) {
    case "find_games":
      return query ? `Looking up the game "${query}"` : "Looking up the game";
    case "search_rules":
      return query ? `Searching the rules for "${query}"` : "Searching the rules";
    default:
      return "Looking something up";
  }
}
