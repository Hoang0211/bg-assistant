import Link from "next/link";
import type { GameRead } from "@/api/types";
import { ExpansionNote, GenreBadges } from "@/features/games/components/game-summary";
import { formatFacts } from "@/features/games/utils/format";

/**
 * One game in the games list, as a card linking to its page: its name, what it's an expansion of,
 * its facts and its genres. `baseName` and `baseLoading` are as for `ExpansionNote`.
 */
export function GameRow({
  game,
  baseName,
  baseLoading,
}: {
  game: GameRead;
  baseName: string | undefined;
  baseLoading: boolean;
}) {
  const facts = formatFacts(game);
  return (
    // The name's link covers the whole card, so the card is one link with the name as its label.
    <li className="hover:bg-muted/50 relative rounded-xl border p-4 transition-colors">
      <h2 className="font-medium">
        <Link
          href={`/games/${game.id}`}
          className="focus-visible:ring-ring/50 rounded-sm outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:ring-3"
        >
          {game.name}
        </Link>
      </h2>
      {game.is_expansion && (
        <p className="text-muted-foreground text-sm">
          <ExpansionNote game={game} baseName={baseName} loading={baseLoading} />
        </p>
      )}
      {facts && <p className="mt-1 text-sm">{facts}</p>}
      <GenreBadges genres={game.genres} className="mt-2" />
    </li>
  );
}
