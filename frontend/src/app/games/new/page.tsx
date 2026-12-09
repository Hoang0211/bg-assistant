import type { Metadata } from "next";
import { NewGame } from "@/features/games/views/new-game";

export const metadata: Metadata = { title: "Add game" };

/** The Add game form. */
export default function NewGamePage() {
  return <NewGame />;
}
