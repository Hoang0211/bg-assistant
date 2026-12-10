import type { Citation, HistoryMessage, RecommendationResult, WebPage } from "@/api/types";
import { AnswerMarkdown } from "@/features/chat/components/answer-markdown";
import { RecommendationCards } from "@/features/chat/components/recommendation-cards";
import { WebSources } from "@/features/chat/components/web-sources";

/** What the user wrote, as they wrote it. */
export function UserMessage({ text }: { text: string }) {
  return (
    <div className="bg-muted ml-auto w-fit max-w-[85%] rounded-2xl px-4 py-2 whitespace-pre-wrap">
      {text}
    </div>
  );
}

/** An assistant's message: its answer, then the games it recommends and the web pages it cites. */
export function AssistantMessage({
  text,
  citations,
  webSources,
  recommendations,
}: {
  text: string;
  citations: Citation[];
  webSources: WebPage[];
  recommendations: RecommendationResult | null | undefined;
}) {
  return (
    <div className="space-y-3">
      {text && <AnswerMarkdown text={text} citations={citations} />}
      {recommendations && recommendations.games.length > 0 && (
        <RecommendationCards games={recommendations.games} />
      )}
      {webSources.length > 0 && <WebSources pages={webSources} />}
    </div>
  );
}

/**
 * One message of a saved conversation. `citations` are the excerpts its citations may open, its own
 * and earlier answers' (see `citableExcerpts`).
 */
export function ChatMessage({
  message,
  citations,
}: {
  message: HistoryMessage;
  citations: Citation[];
}) {
  return message.role === "user" ? (
    <UserMessage text={message.text} />
  ) : (
    <AssistantMessage
      text={message.text}
      citations={citations}
      webSources={message.web_sources}
      recommendations={message.recommendations}
    />
  );
}
