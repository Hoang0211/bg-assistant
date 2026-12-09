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

function renderItem(rulebook: RulebookRead) {
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ul>
        <RulebookItem rulebook={rulebook} />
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

  it("counts a single page as one", () => {
    renderItem({ ...fixture("catan-rules.pdf"), page_count: 1 });

    expect(screen.getByText("1 page")).toBeInTheDocument();
  });

  it("says why a failed rulebook's ingest failed", () => {
    renderItem(fixture("azul-rules.pdf"));

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("page 3 couldn't be read: the reply was cut off")).toBeInTheDocument();
  });

  it("shows no reason for a rulebook that hasn't failed", () => {
    renderItem({ ...fixture("azul-summary.pdf"), error: "left from an earlier ingest" });

    expect(screen.queryByText("left from an earlier ingest")).not.toBeInTheDocument();
  });

  it("warns about pages a ready rulebook kept no text on", () => {
    renderItem(fixture("seafarers-rules.pdf"));

    expect(screen.getByText("No text was kept on page 8.")).toBeInTheDocument();
  });

  it("warns about no pages until the rulebook is ready", () => {
    renderItem({
      ...fixture("catan-almanac.pdf"),
      parse_report: { chunk_count: 0, empty_pages: [3] },
    });

    expect(screen.queryByText(/No text was kept/)).not.toBeInTheDocument();
  });

  it("swaps the name for a rename form, and back with focus on Rename once it closes", () => {
    renderItem(fixture("catan-rules.pdf"));

    fireEvent.click(screen.getByRole("button", { name: "Rename catan-rules.pdf" }));

    expect(screen.getByRole("textbox", { name: "Rulebook name" })).toHaveValue("catan-rules.pdf");
    expect(screen.queryByRole("link", { name: "catan-rules.pdf" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rename catan-rules.pdf" })).toHaveFocus();
  });

  it("leaves focus alone when first shown", () => {
    renderItem(fixture("catan-rules.pdf"));

    expect(screen.getByRole("button", { name: "Rename catan-rules.pdf" })).not.toHaveFocus();
  });

  it("has a Delete button for the rulebook", () => {
    renderItem(fixture("catan-rules.pdf"));

    expect(screen.getByRole("button", { name: "Delete catan-rules.pdf" })).toBeInTheDocument();
  });
});
