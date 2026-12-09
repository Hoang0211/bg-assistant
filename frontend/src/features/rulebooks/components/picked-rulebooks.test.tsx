import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PickedRulebooks } from "@/features/rulebooks/components/picked-rulebooks";

function pdf(name: string, type = "application/pdf") {
  return new File(["%PDF-1.7"], name, { type });
}

function rows() {
  const list = screen.getByRole("list", { name: "Picked rulebooks" });
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

describe("PickedRulebooks", () => {
  it("lists nothing before a file is picked", () => {
    render(<PickedRulebooks files={[]} onAdd={() => {}} onRemove={() => {}} />);

    expect(screen.getByRole("region", { name: "Rulebooks" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Picked rulebooks" })).not.toBeInTheDocument();
  });

  it("hands on the files picked", () => {
    const onAdd = vi.fn();
    render(<PickedRulebooks files={[]} onAdd={onAdd} onRemove={() => {}} />);
    const files = [pdf("rules.pdf"), pdf("faq.pdf")];

    fireEvent.change(screen.getByLabelText("Add rulebooks"), { target: { files } });

    expect(onAdd).toHaveBeenCalledWith(files);
  });

  it("lists each file, saying why one can't be a rulebook", () => {
    render(
      <PickedRulebooks
        files={[pdf("rules.pdf"), pdf("notes.txt", "text/plain")]}
        onAdd={() => {}}
        onRemove={() => {}}
      />,
    );

    expect(rows()).toEqual(["rules.pdfRemove", "notes.txtNot a PDF.Remove"]);
  });

  it("removes a file by its place, so the same file picked twice goes once", () => {
    const onRemove = vi.fn();
    render(
      <PickedRulebooks
        files={[pdf("rules.pdf"), pdf("rules.pdf")]}
        onAdd={() => {}}
        onRemove={onRemove}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Remove rules.pdf" })[1]);

    expect(onRemove).toHaveBeenCalledWith(1);
  });
});
