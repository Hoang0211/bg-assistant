import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Upload } from "@/features/rulebooks/hooks/use-rulebook-uploads";
import { UploadList } from "@/features/rulebooks/components/upload-list";

function pdf(name: string) {
  return new File(["%PDF-1.7"], name, { type: "application/pdf" });
}

const UPLOADING: Upload = { key: 1, gameId: 3, file: pdf("a.pdf"), state: "uploading" };
const SAVED: Upload = { key: 2, gameId: 3, file: pdf("b.pdf"), state: "saved" };
const UNREACHABLE: Upload = {
  key: 3,
  gameId: 3,
  file: pdf("c.pdf"),
  state: "failed",
  message: "Can't reach the backend. Check that it's running, then try again.",
  retryable: true,
};
const UNREADABLE: Upload = {
  key: 4,
  gameId: 3,
  file: pdf("d.pdf"),
  state: "failed",
  message: "the file is not a readable PDF",
  retryable: false,
};
const DUPLICATE: Upload = {
  key: 5,
  gameId: 3,
  file: pdf("e.pdf"),
  state: "failed",
  message: "Already in your library, for Catan: Seafarers.",
  retryable: false,
  // Seafarers' rulebook, whose id isn't its game's, so a link to the wrong one shows.
  duplicateOf: { rulebook_id: 3, game_id: 2, name: "Catan: Seafarers" },
};

function renderList(uploads: Upload[]) {
  const onRetry = vi.fn();
  const onRemove = vi.fn();
  render(<UploadList uploads={uploads} onRetry={onRetry} onRemove={onRemove} />);
  return { onRetry, onRemove };
}

function row(name: string) {
  return screen.getByText(name).closest("li")!;
}

describe("UploadList", () => {
  it("shows each file with how it went", () => {
    renderList([UPLOADING, SAVED, UNREADABLE]);

    expect(row("a.pdf")).toHaveTextContent(/^a\.pdfUploading…$/);
    expect(row("b.pdf")).toHaveTextContent(/^b\.pdfAdded$/);
    expect(row("d.pdf")).toHaveTextContent("the file is not a readable PDF");
  });

  it("offers nothing to do for a file on its way or added", () => {
    renderList([UPLOADING, SAVED]);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers Retry and Remove for a failure the next try may fix", () => {
    const { onRetry, onRemove } = renderList([UNREACHABLE]);

    fireEvent.click(screen.getByRole("button", { name: "Retry c.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove c.pdf" }));

    expect(onRetry).toHaveBeenCalledExactlyOnceWith(3);
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(3);
  });

  it("offers only Remove for a file the backend refused", () => {
    renderList([UNREADABLE]);

    expect(
      within(row("d.pdf"))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Remove"]);
  });

  it("links a duplicate to the game it's already in", () => {
    renderList([DUPLICATE]);

    expect(row("e.pdf")).toHaveTextContent("Already in your library, for Catan: Seafarers.");
    expect(within(row("e.pdf")).getByRole("link", { name: "Catan: Seafarers" })).toHaveAttribute(
      "href",
      "/games/2",
    );
  });

  it("keeps a live region for the results, with no list while there are no files", () => {
    const { container } = render(<UploadList uploads={[]} onRetry={vi.fn()} onRemove={vi.fn()} />);

    expect(container.firstElementChild).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("lists the files inside the live region", () => {
    const { container } = render(
      <UploadList uploads={[UPLOADING]} onRetry={vi.fn()} onRemove={vi.fn()} />,
    );

    expect(container.firstElementChild).toContainElement(
      screen.getByRole("list", { name: "Uploads" }),
    );
  });
});
