import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { HistoryMessage } from "@/api/types";
import { ChatMessage } from "@/features/chat/components/chat-message";
import { conversationDetails } from "@/mocks/fixtures";

function message(fields: Partial<HistoryMessage>): HistoryMessage {
  return { role: "assistant", text: "Hi", citations: [], web_sources: [], ...fields };
}

const recommended = conversationDetails[1].messages[1].recommendations!;
const source = { title: "Catan FAQ", url: "https://example.com/faq" };

describe("ChatMessage", () => {
  it("shows what the user wrote as written, not as Markdown", () => {
    render(
      <ChatMessage message={message({ role: "user", text: "**Two** players?" })} citations={[]} />,
    );

    expect(screen.getByText("**Two** players?")).toBeInTheDocument();
  });

  it.each<[string, Partial<HistoryMessage>, boolean]>([
    ["with games", { recommendations: recommended }, true],
    ["found none", { recommendations: { ...recommended, games: [] } }, false],
    ["no recommendation", {}, false],
  ])("shows game cards for a recommendation %s: %s", (_, fields, shown) => {
    render(<ChatMessage message={message(fields)} citations={[]} />);

    expect(screen.queryByRole("list", { name: "Recommended games" }) !== null).toBe(shown);
  });

  it.each<[string, Partial<HistoryMessage>, boolean]>([
    ["with pages", { web_sources: [source] }, true],
    ["without any", {}, false],
  ])("shows a web answer's sources %s: %s", (_, fields, shown) => {
    render(<ChatMessage message={message(fields)} citations={[]} />);

    expect(screen.queryByText("Sources") !== null).toBe(shown);
  });

  it("links its citations to the excerpts it's given, not only its own", () => {
    const [, answer] = conversationDetails[0].messages;
    render(
      <ChatMessage
        message={message({ text: "Move it [Catan p. 8].", citations: [] })}
        citations={answer.citations}
      />,
    );

    expect(screen.getByRole("link", { name: "[Catan p. 8]" })).toHaveAttribute(
      "href",
      "/rulebooks/1?page=8",
    );
  });
});
