import type { Metadata } from "next";
import { RulebookDetail } from "@/features/rulebooks/views/rulebook-detail";
import { idOrNotFound } from "@/lib/route-id";

// The file name isn't known on the server: the page's data loads in the browser.
export const metadata: Metadata = { title: "Rulebook" };

/** A rulebook's page, with its PDF. An id that can't be a rulebook's shows the not-found page. */
export default async function RulebookPage({ params }: PageProps<"/rulebooks/[id]">) {
  const { id } = await params;
  return <RulebookDetail rulebookId={idOrNotFound(id)} />;
}
