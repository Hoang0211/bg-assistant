import { CircleAlert, Search } from "lucide-react";
import type { Citation } from "@/api/types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AssistantMessage } from "@/features/chat/components/chat-message";
import { lookupText } from "@/features/chat/utils/lookups";
import type { Reply } from "@/features/chat/utils/reply";

/**
 * A reply as it's written: the lookups the agent makes until the answer's text starts, "Thinking…"
 * until anything else shows, the answer so far, and why it failed if it did. A question it stops on
 * is shown by the chat, after it. Its citations open its own excerpts, then `earlierCitations`, the
 * excerpts of the chat's saved messages.
 */
export function LiveReply({
  reply,
  earlierCitations,
}: {
  reply: Reply;
  earlierCitations: Citation[];
}) {
  const thinking =
    reply.status === "streaming" &&
    !reply.text &&
    reply.lookups.length === 0 &&
    reply.recommendations === null;
  return (
    <div className="space-y-3">
      {reply.lookups.length > 0 && !reply.text && (
        <ul aria-label="Lookups" className="text-muted-foreground space-y-1 text-sm">
          {reply.lookups.map((lookup, index) => (
            <li key={index} className="flex items-center gap-2">
              <Search aria-hidden="true" className="size-3.5 shrink-0" />
              {lookupText(lookup)}
            </li>
          ))}
        </ul>
      )}
      {thinking && (
        <p role="status" className="text-muted-foreground animate-pulse text-sm">
          Thinking…
        </p>
      )}
      <AssistantMessage
        text={reply.text}
        citations={[...reply.citations, ...earlierCitations]}
        webSources={reply.webSources}
        recommendations={reply.recommendations}
      />
      {reply.error && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{reply.error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
