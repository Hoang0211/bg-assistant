"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import type { ChatQuestion as Question } from "@/api/types";
import { Button } from "@/components/ui/button";

/**
 * The question a reply stopped on, with its options as quick answers. With one answer to pick,
 * an option sends itself; with several (`multiple`, such as the expansions in play), options are
 * picked, each then shown with a check, and sent together with Send answer. A typed message answers it too.
 * With no options, only the question shows: the message box is the way to answer it.
 */
export function ChatQuestion({
  question,
  disabled,
  onAnswer,
}: {
  question: Question;
  disabled: boolean;
  onAnswer: (answer: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);

  function toggle(option: string) {
    setPicked((current) =>
      current.includes(option) ? current.filter((one) => one !== option) : [...current, option],
    );
  }

  return (
    <div className="space-y-3">
      <p>{question.question}</p>
      {question.options.length > 0 && (
        <>
          <div role="group" aria-label="Quick answers" className="flex flex-wrap gap-2">
            {question.options.map((option) =>
              question.multiple ? (
                <Button
                  key={option}
                  // Picked ones stay lighter than Send answer, with a check, so they don't look like it.
                  variant={picked.includes(option) ? "secondary" : "outline"}
                  size="sm"
                  aria-pressed={picked.includes(option)}
                  disabled={disabled}
                  onClick={() => toggle(option)}
                >
                  {picked.includes(option) && <Check aria-hidden="true" />}
                  {option}
                </Button>
              ) : (
                <Button
                  key={option}
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => onAnswer(option)}
                >
                  {option}
                </Button>
              ),
            )}
          </div>
          {question.multiple && (
            <Button
              size="sm"
              disabled={disabled || picked.length === 0}
              // In the options' order, whatever order they were picked in.
              onClick={() =>
                onAnswer(question.options.filter((option) => picked.includes(option)).join(", "))
              }
            >
              Send answer
            </Button>
          )}
          <p className="text-muted-foreground text-sm">Or type your own answer.</p>
        </>
      )}
    </div>
  );
}
