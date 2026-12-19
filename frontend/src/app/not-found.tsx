import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

/**
 * A URL with no page, or an id that can't be a game's, rulebook's or chat's, shown under the
 * header with ways back into the app. An id that could be one but isn't in the library is told
 * apart on its own page instead (`NotInLibrary`).
 */
export default function NotFound() {
  return (
    <div className="rounded-xl border border-dashed p-8 text-center">
      <h1 className="font-medium">This page doesn&apos;t exist</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        The link may be wrong, or what it pointed to was deleted.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Start a chat
        </Link>
        <Link href="/games" className={buttonVariants({ variant: "outline" })}>
          Go to games
        </Link>
      </div>
    </div>
  );
}
