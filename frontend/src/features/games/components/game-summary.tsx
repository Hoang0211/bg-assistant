import Link from "next/link";
import type { GameRead } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * What an expansion is an expansion of: "Expansion · Catan". `baseName` comes from the games list,
 * so it's undefined while that list `loading`s, or if it failed. With `linked`, the base game
 * links to its page, which needs only its id.
 */
export function ExpansionNote({
  game,
  baseName,
  loading,
  linked = false,
}: {
  game: GameRead;
  baseName: string | undefined;
  loading: boolean;
  linked?: boolean;
}) {
  if (game.base_game_id == null) {
    return <>Expansion · base game not added</>;
  }
  if (loading) {
    return (
      <>
        Expansion ·{" "}
        {/* A span, as a skeleton inside a paragraph: Skeleton is a div, which can't go there. It
            has no text, so screen readers read "loading" in its place. */}
        <span className="bg-muted inline-block h-3.5 w-16 animate-pulse rounded-md align-middle" />
        <span className="sr-only">loading</span>
      </>
    );
  }
  if (!linked) {
    return <>{baseName === undefined ? "Expansion" : `Expansion · ${baseName}`}</>;
  }
  return (
    <>
      Expansion ·{" "}
      <Link href={`/games/${game.base_game_id}`} className="underline underline-offset-3">
        {baseName ?? "base game"}
      </Link>
    </>
  );
}

/** A game's genres as badges; nothing when it has none. */
export function GenreBadges({ genres, className }: { genres: string[]; className?: string }) {
  if (genres.length === 0) {
    return null;
  }
  return (
    <ul aria-label="Genres" className={cn("flex flex-wrap gap-1", className)}>
      {genres.map((genre) => (
        <li key={genre}>
          <Badge variant="secondary">{genre}</Badge>
        </li>
      ))}
    </ul>
  );
}
