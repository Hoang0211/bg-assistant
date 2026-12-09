import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AddRulebooksButton } from "@/features/rulebooks/components/add-rulebooks-button";

function pdf(name: string) {
  return new File(["%PDF-1.7"], name, { type: "application/pdf" });
}

describe("AddRulebooksButton", () => {
  it("picks several PDFs at once", () => {
    render(<AddRulebooksButton onFiles={vi.fn()} />);

    const input = screen.getByLabelText("Add rulebooks");

    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveAttribute("multiple");
    expect(input).toHaveAttribute("accept", "application/pdf,.pdf");
  });

  it("hands over the picked files, and clears the input so the same file can be picked again", () => {
    const onFiles = vi.fn();
    render(<AddRulebooksButton onFiles={onFiles} />);
    const input = screen.getByLabelText<HTMLInputElement>("Add rulebooks");
    const files = [pdf("a.pdf"), pdf("b.pdf")];
    const clear = vi.spyOn(input, "value", "set");

    fireEvent.change(input, { target: { files } });

    expect(onFiles).toHaveBeenCalledExactlyOnceWith(files);
    expect(clear).toHaveBeenCalledWith("");
  });

  it("hands over nothing when the picker is closed without a file", () => {
    const onFiles = vi.fn();
    render(<AddRulebooksButton onFiles={onFiles} />);

    fireEvent.change(screen.getByLabelText("Add rulebooks"), { target: { files: [] } });

    expect(onFiles).not.toHaveBeenCalled();
  });
});
