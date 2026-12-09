import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RulebookActions } from "@/features/rulebooks/components/rulebook-actions";
import { useRulebookEditing } from "@/features/rulebooks/hooks/use-rulebook-editing";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";

const CATAN_RULES = rulebooks.find((rulebook) => rulebook.filename === "catan-rules.pdf")!;

/** The actions, with the form they opened named once one is open. */
function Harness({ canMove, onDeleted }: { canMove?: boolean; onDeleted?: () => void }) {
  const editing = useRulebookEditing();
  return editing.form ? (
    <p>Open: {editing.form}</p>
  ) : (
    <RulebookActions
      rulebook={CATAN_RULES}
      editing={editing}
      canMove={canMove}
      onDeleted={onDeleted}
    />
  );
}

function renderActions(props: { canMove?: boolean; onDeleted?: () => void } = {}) {
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <Harness {...props} />
    </QueryClientProvider>,
  );
}

describe("RulebookActions", () => {
  it("has Rename and Delete for the rulebook, and no Move unless it can move", () => {
    renderActions();

    expect(screen.getByRole("button", { name: "Rename catan-rules.pdf" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete catan-rules.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Move/ })).not.toBeInTheDocument();
  });

  it("opens the rename form", () => {
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Rename catan-rules.pdf" }));

    expect(screen.getByText("Open: rename")).toBeInTheDocument();
  });

  it("opens the move form when it can move", () => {
    renderActions({ canMove: true });

    fireEvent.click(screen.getByRole("button", { name: "Move catan-rules.pdf" }));

    expect(screen.getByText("Open: move")).toBeInTheDocument();
  });

  it("says when the rulebook is deleted", async () => {
    const onDeleted = vi.fn();
    renderActions({ onDeleted });

    fireEvent.click(screen.getByRole("button", { name: "Delete catan-rules.pdf" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  });
});
