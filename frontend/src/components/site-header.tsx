"use client";

import { BookOpen, Dices, MessageSquare } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** The header's sections. A section is current on its own paths and every page below them. */
const SECTIONS = [
  // A new chat lives at /, and a started one at /chat/<id>.
  { href: "/", label: "Chat", icon: MessageSquare, paths: ["/", "/chat"] },
  { href: "/games", label: "Games", icon: Dices, paths: ["/games"] },
  { href: "/rulebooks", label: "Rulebooks", icon: BookOpen, paths: ["/rulebooks"] },
];

/**
 * How a section's link is current: "page" when it leads to the page shown, "true" on another page
 * of its section, so a screen reader doesn't call a link to the list the current page on an edit form.
 */
function currentAs(pathname: string, href: string, paths: string[]): "page" | "true" | undefined {
  if (pathname === href) {
    return "page";
  }
  const inSection = paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  return inSection ? "true" : undefined;
}

/** The app's name and main navigation; on narrow screens the name is centered above the sections. */
export function SiteHeader() {
  const pathname = usePathname();

  return (
    <header className="border-b">
      <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <Link href="/" className="font-heading self-center text-lg font-semibold sm:self-auto">
          Board Game Assistant
        </Link>
        <nav aria-label="Main">
          <ul className="flex gap-1">
            {SECTIONS.map(({ href, label, icon: Icon, paths }) => {
              const current = currentAs(pathname, href, paths);
              return (
                <li key={href} className="flex-1 sm:flex-none">
                  <Link
                    href={href}
                    aria-current={current}
                    className={cn(
                      "focus-visible:ring-ring/50 flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors outline-none focus-visible:ring-3",
                      current
                        ? "bg-secondary text-secondary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Icon aria-hidden="true" className="size-4" />
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </header>
  );
}
