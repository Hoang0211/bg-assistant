import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RulebookStatus } from "@/features/rulebooks/components/rulebook-status";

describe("RulebookStatus", () => {
  it.each([
    ["uploaded", "Waiting"],
    ["processing", "Parsing"],
    ["ready", "Ready"],
    ["incomplete", "Incomplete"],
    ["failed", "Failed"],
  ] as const)("calls a rulebook that's %s %s", (status, label) => {
    const { container } = render(<RulebookStatus status={status} />);

    expect(container).toHaveTextContent(new RegExp(`^${label}$`));
  });

  it("spins an icon, hidden from screen readers, while parsing", () => {
    render(<RulebookStatus status="processing" />);

    const icon = screen.getByText("Parsing").querySelector("svg");
    expect(icon).toHaveClass("animate-spin");
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });
});
