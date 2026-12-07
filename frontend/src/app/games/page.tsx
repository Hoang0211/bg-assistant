import type { Metadata } from "next";

export const metadata: Metadata = { title: "Games" };

/** The game library. Milestone 8 lists the games here. */
export default function GamesPage() {
  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">Games</h1>
      <p className="text-muted-foreground mt-2">Your board game library will be listed here.</p>
    </>
  );
}
