import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { RulebookRead } from "@/api/types";
import { RulebookNotes } from "@/features/rulebooks/components/rulebook-notes";
import { INDEX_ERROR, rulebooks } from "@/mocks/fixtures";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

describe("RulebookNotes", () => {
  it("says why an incomplete rulebook's parse stopped, and how many pages aren't read", () => {
    render(<RulebookNotes rulebook={fixture("azul-rules.pdf")} />);

    expect(screen.getByText("Connection error.")).toBeInTheDocument();
    expect(
      screen.getByText("4 of 8 pages aren't read yet, so it can't be searched."),
    ).toBeInTheDocument();
  });

  it("only counts the pages of an incomplete rulebook whose parse went to its end", () => {
    // Every page tried, some failed: each page's reason is in the Text tab.
    const { container } = render(
      <RulebookNotes rulebook={{ ...fixture("azul-rules.pdf"), error: null }} />,
    );

    expect(container).toHaveTextContent(
      /^4 of 8 pages aren't read yet, so it can't be searched\.$/,
    );
  });

  it("says why a failed rulebook's ingest failed", () => {
    render(
      <RulebookNotes
        rulebook={{ ...fixture("catan-rules.pdf"), status: "failed", error: INDEX_ERROR }}
      />,
    );

    expect(screen.getByText(INDEX_ERROR)).toBeInTheDocument();
  });

  it("starts the reason with a capital letter, as a line of its own", () => {
    render(
      <RulebookNotes
        rulebook={{ ...fixture("azul-rules.pdf"), error: "the model's API refused the request" }}
      />,
    );

    expect(screen.getByText("The model's API refused the request")).toBeInTheDocument();
  });

  it.each(["uploaded", "processing", "ready"] as const)(
    "shows no reason for a rulebook %s",
    (status) => {
      render(
        <RulebookNotes
          rulebook={{ ...fixture("azul-rules.pdf"), status, error: "left from an earlier ingest" }}
        />,
      );

      expect(screen.queryByText("left from an earlier ingest")).not.toBeInTheDocument();
    },
  );

  it("warns about pages a ready rulebook kept no text on", () => {
    render(<RulebookNotes rulebook={fixture("seafarers-rules.pdf")} />);

    expect(screen.getByText("No text was kept on page 8.")).toBeInTheDocument();
  });

  it("warns about no pages until the rulebook is ready", () => {
    render(
      <RulebookNotes
        rulebook={{
          ...fixture("catan-almanac.pdf"),
          parse_report: { chunk_count: 0, empty_pages: [3] },
        }}
      />,
    );

    expect(screen.queryByText(/No text was kept/)).not.toBeInTheDocument();
  });
});
