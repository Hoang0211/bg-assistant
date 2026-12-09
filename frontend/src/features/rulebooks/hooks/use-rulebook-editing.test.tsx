import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useRulebookEditing } from "@/features/rulebooks/hooks/use-rulebook-editing";

/** The two buttons that open a form, or, while one is open, its name and Close. */
function Harness() {
  const { form, open, close, renameButton, moveButton } = useRulebookEditing();
  if (form) {
    return (
      <>
        <p>Open: {form}</p>
        <button onClick={close}>Close</button>
      </>
    );
  }
  return (
    <>
      <button ref={renameButton} onClick={() => open("rename")}>
        Rename
      </button>
      <button ref={moveButton} onClick={() => open("move")}>
        Move
      </button>
    </>
  );
}

describe("useRulebookEditing", () => {
  it.each(["Rename", "Move"])("opens %s's form, and gives it focus back once closed", (name) => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name }));

    expect(screen.getByText(`Open: ${name.toLowerCase()}`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.getByRole("button", { name })).toHaveFocus();
  });

  it("leaves focus alone when first shown", () => {
    render(<Harness />);

    expect(screen.getByRole("button", { name: "Rename" })).not.toHaveFocus();
    expect(screen.getByRole("button", { name: "Move" })).not.toHaveFocus();
  });
});
