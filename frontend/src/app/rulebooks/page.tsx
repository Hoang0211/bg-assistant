import type { Metadata } from "next";

export const metadata: Metadata = { title: "Rulebooks" };

/** Every rulebook in the library. Milestone 8 lists them here. */
export default function RulebooksPage() {
  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">Rulebooks</h1>
      <p className="text-muted-foreground mt-2">
        Every rulebook in your library will be listed here.
      </p>
    </>
  );
}
