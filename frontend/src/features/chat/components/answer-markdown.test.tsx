import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Citation } from "@/api/types";
import { AnswerMarkdown } from "@/features/chat/components/answer-markdown";

const catan: Citation = {
  chunk_id: 31,
  rulebook_id: 1,
  game_name: "Catan",
  section_path: "Turn Overview > Rolling a 7",
  page_start: 8,
  page_end: 8,
};

describe("AnswerMarkdown", () => {
  it("shows the Markdown, with a citation linking to its rulebook's page in a new tab", () => {
    render(<AnswerMarkdown text={"- Discard **half** [Catan p. 8]."} citations={[catan]} />);

    expect(screen.getByRole("listitem")).toHaveTextContent("Discard half [Catan p. 8].");
    expect(screen.getByText("half").tagName).toBe("STRONG");
    const link = screen.getByRole("link", { name: "[Catan p. 8]" });
    expect(link).toHaveAttribute("href", "/rulebooks/1?page=8");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("opens a web link in a new tab", () => {
    render(<AnswerMarkdown text="See [the FAQ](https://example.com/faq)." citations={[]} />);

    expect(screen.getByRole("link", { name: "the FAQ" })).toHaveAttribute("target", "_blank");
  });

  it("never renders raw HTML in the text", () => {
    const { container } = render(
      <AnswerMarkdown text={'Hi <img src="x" onerror="alert(1)"> there'} citations={[]} />,
    );

    expect(container.querySelector("img")).toBeNull();
  });
});
