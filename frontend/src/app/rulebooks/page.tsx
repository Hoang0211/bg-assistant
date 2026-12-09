import type { Metadata } from "next";
import { RulebookLibrary } from "@/features/rulebooks/views/rulebook-library";

export const metadata: Metadata = { title: "Rulebooks" };

/** Every rulebook in the library. */
export default function RulebooksPage() {
  return (
    <div className="space-y-6">
      <h1 className="font-heading text-2xl font-semibold">Rulebooks</h1>
      <RulebookLibrary />
    </div>
  );
}
