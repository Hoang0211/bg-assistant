import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { RulebookRead } from "@/api/types";
import { RulebookItem } from "@/features/rulebooks/components/rulebook-item";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

function renderItem(rulebook: RulebookRead, inLibrary = false) {
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ul>
        <RulebookItem rulebook={rulebook} inLibrary={inLibrary} />
      </ul>
    </QueryClientProvider>,
  );
}

describe("RulebookItem", () => {
  it("links the rulebook's name to its page, with its page count and status", () => {
    renderItem(fixture("catan-rules.pdf"));

    expect(screen.getByRole("link", { name: "catan-rules.pdf" })).toHaveAttribute(
      "href",
      "/rulebooks/1",
    );
    expect(screen.getByText("16 pages")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
  });

  // Which notes show, and when, is in RulebookNotes' tests.
  it("shows the rulebook's notes", () => {
    renderItem(fixture("azul-rules.pdf"));

    expect(screen.getByText("page 3 couldn't be read: the reply was cut off")).toBeInTheDocument();
  });

  // Which actions show, and focus going back to them, are in RulebookActions' and
  // useRulebookEditing's tests.
  it("swaps the name for a rename form, and back once it closes", () => {
    renderItem(fixture("catan-rules.pdf"));

    fireEvent.click(screen.getByRole("button", { name: "Rename catan-rules.pdf" }));

    expect(screen.getByRole("textbox", { name: "Rulebook name" })).toHaveValue("catan-rules.pdf");
    expect(screen.queryByRole("link", { name: "catan-rules.pdf" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "catan-rules.pdf" })).toBeInTheDocument();
  });

  it("names no game and can't move on its game's page", () => {
    renderItem(fixture("catan-rules.pdf"));

    expect(screen.queryByRole("link", { name: "Catan" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Move/ })).not.toBeInTheDocument();
  });

  it("links to its game in the library's list", () => {
    renderItem(fixture("seafarers-rules.pdf"), true);

    expect(screen.getByRole("link", { name: "Catan: Seafarers" })).toHaveAttribute(
      "href",
      "/games/2",
    );
  });

  it("swaps the name for a move form in the library's list, and back once it closes", () => {
    renderItem(fixture("catan-rules.pdf"), true);

    fireEvent.click(screen.getByRole("button", { name: "Move catan-rules.pdf" }));

    expect(screen.getByRole("combobox", { name: "Move catan-rules.pdf to" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "catan-rules.pdf" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "catan-rules.pdf" })).toBeInTheDocument();
  });
});
