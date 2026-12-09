import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

/** What an item's page shows for an id with no game or rulebook, with a way back to the list. */
export function NotInLibrary({ item }: { item: "game" | "rulebook" }) {
  return (
    <div className="rounded-xl border border-dashed p-8 text-center">
      <p className="font-medium">This {item} isn&apos;t in your library</p>
      <p className="text-muted-foreground mt-1 text-sm">It may have been deleted.</p>
      <Link
        href={`/${item}s`}
        className={buttonVariants({ variant: "outline", className: "mt-4" })}
      >
        Back to {item}s
      </Link>
    </div>
  );
}
