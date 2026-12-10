import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import { MessageForm } from "@/features/chat/components/message-form";

function renderForm(disabled = false, onSend = vi.fn(() => Promise.resolve())) {
  render(<MessageForm disabled={disabled} placeholder="Ask a question" onSend={onSend} />);
  return onSend;
}

function box() {
  return screen.getByRole("textbox", { name: "Message" });
}

function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
}

describe("MessageForm", () => {
  it("sends the message, trimmed, with Send, and empties the box", async () => {
    const onSend = renderForm();

    type("  How does the robber work?  ");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(onSend).toHaveBeenCalledWith("How does the robber work?"));
    expect(box()).toHaveValue("");
  });

  it("sends with Enter, but not with Shift+Enter or while a character is composed", async () => {
    const onSend = renderForm();
    type("Hi");

    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    // A send would call onSend once the form's checks, which wait a turn, have passed.
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("Hi"));
  });

  it("asks for a message instead of sending an empty one", async () => {
    const onSend = renderForm();

    type("   ");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Write a message first.");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("sends nothing while disabled, leaving the message in the box", async () => {
    const onSend = renderForm(true);
    type("Hi");

    fireEvent.keyDown(box(), { key: "Enter" });
    await act(() => new Promise((resolve) => setTimeout(resolve)));

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();
    expect(box()).toHaveValue("Hi");
  });

  it("puts the message back with the error when sending fails", async () => {
    renderForm(
      false,
      vi.fn(() => Promise.reject(new ApiError(422, { detail: "game 99 does not exist" }))),
    );

    type("Hi");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("game 99 does not exist");
    expect(box()).toHaveValue("Hi");
  });
});
