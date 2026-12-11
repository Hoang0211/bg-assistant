import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChatQuestion as Question } from "@/api/types";
import { ChatQuestion } from "@/features/chat/components/chat-question";

const OPTIONS = ["Seafarers", "Cities & Knights", "None"];

function question(multiple: boolean, options = OPTIONS): Question {
  return {
    type: "clarification",
    question: multiple ? "Which expansions are in play?" : "Which game?",
    options,
    multiple,
  };
}

function renderQuestion(multiple: boolean, disabled = false, options = OPTIONS) {
  const onAnswer = vi.fn();
  render(
    <ChatQuestion question={question(multiple, options)} disabled={disabled} onAnswer={onAnswer} />,
  );
  return onAnswer;
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("ChatQuestion", () => {
  it("sends an option as the answer when one is to be picked", () => {
    const onAnswer = renderQuestion(false);

    press("Seafarers");

    expect(onAnswer).toHaveBeenCalledWith("Seafarers");
    expect(screen.queryByRole("button", { name: "Send answer" })).not.toBeInTheDocument();
  });

  it("sends the options picked together, in the options' order, when several may be", () => {
    const onAnswer = renderQuestion(true);
    expect(screen.getByRole("button", { name: "Send answer" })).toBeDisabled();

    press("Cities & Knights");
    press("None");
    press("Seafarers");
    press("None");

    expect(screen.getByRole("button", { name: "Seafarers" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "None" })).toHaveAttribute("aria-pressed", "false");
    expect(onAnswer).not.toHaveBeenCalled();
    press("Send answer");
    expect(onAnswer).toHaveBeenCalledWith("Seafarers, Cities & Knights");
  });

  it.each<[string, boolean, string[], boolean]>([
    ["one to pick, with options", false, OPTIONS, true],
    ["several to pick, with options", true, OPTIONS, true],
    ["one to pick, with none", false, [], false],
    ["several to pick, with none", true, [], false],
  ])(
    "shows the quick answers and the hint only with options: %s",
    (_, multiple, options, shown) => {
      renderQuestion(multiple, false, options);

      expect(screen.queryByRole("group", { name: "Quick answers" }) !== null).toBe(shown);
      expect(screen.queryAllByRole("button").length > 0).toBe(shown);
      expect(screen.queryByText("Or type your own answer.") !== null).toBe(shown);
    },
  );

  it.each([false, true])("turns every button off while disabled (multiple: %s)", (multiple) => {
    renderQuestion(multiple, true);

    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
  });
});
