import type { ComponentProps } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Citation } from "@/api/types";
import { linkCitations } from "@/features/chat/utils/citations";

/**
 * A link in an answer: a citation to a rulebook's page, or a web page. It opens in a new tab, so
 * the chat stays as it is, and leaving it can't stop a reply being written.
 */
function AnswerLink({ href, children }: ComponentProps<"a">) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

/**
 * An assistant's answer, written in Markdown, with each "[Catan p. 12]" a link to the excerpt it
 * cites. Raw HTML in the text is left out, never rendered.
 */
export function AnswerMarkdown({ text, citations }: { text: string; citations: Citation[] }) {
  return (
    // The same size as the user's messages; the lines about the reply (lookups, sources) are smaller.
    <div className="prose prose-neutral dark:prose-invert max-w-none">
      <Markdown remarkPlugins={[remarkGfm]} components={{ a: AnswerLink }}>
        {linkCitations(text, citations)}
      </Markdown>
    </div>
  );
}
