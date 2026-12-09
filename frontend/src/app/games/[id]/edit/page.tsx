import type { Metadata } from "next";
import { gameIdOrNotFound } from "@/features/games/utils/game-id";
import { EditGame } from "@/features/games/views/edit-game";

// The name isn't known on the server: the page's data loads in the browser.
export const metadata: Metadata = { title: "Edit game" };

/** A game's edit form. An id that can't be a game's shows the not-found page. */
export default async function EditGamePage({ params }: PageProps<"/games/[id]/edit">) {
  const { id } = await params;
  return <EditGame gameId={gameIdOrNotFound(id)} />;
}
