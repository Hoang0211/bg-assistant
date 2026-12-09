import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { RulebookRead } from "@/api/types";
import { RulebookNotes } from "@/features/rulebooks/components/rulebook-notes";
import { rulebooks } from "@/mocks/fixtures";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

describe("RulebookNotes", () => {
  it("says why a failed rulebook's ingest failed", () => {
    render(<RulebookNotes rulebook={fixture("azul-rules.pdf")} />);

    expect(screen.getByText("page 3 couldn't be read: the reply was cut off")).toBeInTheDocument();
  });

  it("shows no reason for a rulebook that hasn't failed", () => {
    render(
      <RulebookNotes
        rulebook={{ ...fixture("azul-summary.pdf"), error: "left from an earlier ingest" }}
      />,
    );

    expect(screen.queryByText("left from an earlier ingest")).not.toBeInTheDocument();
  });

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
