import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { GameList } from "@/features/games/views/game-list";

export const metadata: Metadata = { title: "Games" };

/** The game library. */
export default function GamesPage() {
  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-heading text-2xl font-semibold">Games</h1>
        <Link href="/games/new" className={buttonVariants()}>
          <Plus aria-hidden="true" />
          Add game
        </Link>
      </div>
      <GameList />
    </>
  );
}
