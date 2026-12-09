import type { Metadata } from "next";
import { gameIdOrNotFound } from "@/features/games/utils/game-id";
import { GameDetail } from "@/features/games/views/game-detail";

// The name isn't known on the server: the page's data loads in the browser.
export const metadata: Metadata = { title: "Game" };

/** A game's page. An id that can't be a game's shows the not-found page. */
export default async function GamePage({ params }: PageProps<"/games/[id]">) {
  const { id } = await params;
  return <GameDetail gameId={gameIdOrNotFound(id)} />;
}
