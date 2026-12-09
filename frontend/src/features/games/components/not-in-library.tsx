import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

/** What a game's page shows for an id with no game, with a way back to the games. */
export function NotInLibrary() {
  return (
    <div className="rounded-xl border border-dashed p-8 text-center">
      <p className="font-medium">This game isn&apos;t in your library</p>
      <p className="text-muted-foreground mt-1 text-sm">It may have been deleted.</p>
      <Link href="/games" className={buttonVariants({ variant: "outline", className: "mt-4" })}>
        Back to games
      </Link>
    </div>
  );
}
