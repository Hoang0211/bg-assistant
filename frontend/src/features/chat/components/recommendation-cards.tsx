import type { GameCard } from "@/api/types";
import { GenreBadges } from "@/features/games/components/game-summary";
import { formatFacts } from "@/features/games/utils/format";

/**
 * The games a recommendation found, best first, each a card linking to its page in a new tab, so
 * the chat stays as it is.
 */
export function RecommendationCards({ games }: { games: GameCard[] }) {
  return (
    <ul aria-label="Recommended games" className="grid gap-2 sm:grid-cols-2">
      {games.map((game) => {
        const facts = formatFacts(game);
        return (
          // The name's link covers the whole card, so the card is one link with the name as its label.
          <li
            key={game.id}
            className="hover:bg-muted/50 relative rounded-xl border p-3 transition-colors"
          >
            <a
              href={`/games/${game.id}`}
              target="_blank"
              rel="noreferrer"
              className="focus-visible:ring-ring/50 font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:ring-3"
            >
              {game.name}
            </a>
            {facts && <p className="text-muted-foreground mt-1 text-sm">{facts}</p>}
            <GenreBadges genres={game.genres} className="mt-2" />
          </li>
        );
      })}
    </ul>
  );
}
