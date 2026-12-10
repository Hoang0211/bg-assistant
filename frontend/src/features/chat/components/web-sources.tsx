import type { WebPage } from "@/api/types";

/** The pages a web answer cites, each opening in a new tab. */
export function WebSources({ pages }: { pages: WebPage[] }) {
  return (
    <div className="text-sm">
      <p className="text-muted-foreground font-medium">Sources</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {pages.map((page) => (
          <li key={page.url}>
            <a
              href={page.url}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2"
            >
              {page.title}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
