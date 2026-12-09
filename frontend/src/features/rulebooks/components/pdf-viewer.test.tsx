import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PdfViewer } from "@/features/rulebooks/components/pdf-viewer";

type Outcome = "draws" | "can't load" | "can't draw" | "is still drawing";

// What each page does once asked for; page 1 draws unless a test says otherwise.
const { outcomes } = vi.hoisted(() => ({ outcomes: new Map<number, Outcome>() }));

// react-pdf draws on a canvas with pdf.js, which jsdom has neither of: these stand-ins say what
// each page did, as react-pdf's own callbacks would.
vi.mock("react-pdf", async () => {
  const { useEffect } = await import("react");
  return {
    pdfjs: { GlobalWorkerOptions: {} },
    Document: ({
      children,
      onLoadSuccess,
    }: {
      children: React.ReactNode;
      onLoadSuccess: (pdf: { numPages: number }) => void;
    }) => {
      useEffect(() => onLoadSuccess({ numPages: 3 }), [onLoadSuccess]);
      return <div>{children}</div>;
    },
    Page: ({
      pageNumber,
      onLoadError,
      onRenderError,
      onRenderSuccess,
    }: {
      pageNumber: number;
      onLoadError?: (error: Error) => void;
      onRenderError?: (error: Error) => void;
      onRenderSuccess?: () => void;
    }) => {
      const outcome = outcomes.get(pageNumber) ?? "draws";
      useEffect(() => {
        if (outcome === "draws") {
          onRenderSuccess?.();
        } else if (outcome === "can't load") {
          onLoadError?.(new Error("broken page"));
        } else if (outcome === "can't draw") {
          onRenderError?.(new Error("broken page"));
        }
      }, [outcome, onLoadError, onRenderError, onRenderSuccess]);
      return <p data-testid="pdf-page">PDF page {pageNumber}</p>;
    },
  };
});

// jsdom has no ResizeObserver, nor any width: the viewer is 600 pixels wide.
vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(private readonly onResize: ResizeObserverCallback) {}
    observe() {
      this.onResize([{ contentRect: { width: 600 } } as ResizeObserverEntry], this as never);
    }
    disconnect() {}
  },
);

function renderViewer() {
  const view = render(<PdfViewer url="/rules.pdf" page={1} onPageChange={() => {}} />);
  return (page: number) =>
    view.rerender(<PdfViewer url="/rules.pdf" page={page} onPageChange={() => {}} />);
}

/** The pages in the viewer, each as its text and whether it can be seen. */
function pages() {
  return screen.getAllByTestId("pdf-page").map((page) => ({
    text: page.textContent,
    seen: !page.parentElement!.classList.contains("invisible"),
  }));
}

beforeEach(() => {
  outcomes.clear();
});

describe("PdfViewer", () => {
  it("shows the next page once it's drawn, in place of the last", async () => {
    const turnTo = renderViewer();
    await screen.findByText("Page 1 of 3");

    turnTo(2);

    expect(pages()).toEqual([{ text: "PDF page 2", seen: true }]);
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
  });

  it("keeps the last page on screen while the next is being drawn, out of sight", async () => {
    outcomes.set(2, "is still drawing");
    const turnTo = renderViewer();
    await screen.findByText("Page 1 of 3");

    turnTo(2);

    expect(pages()).toEqual([
      { text: "PDF page 1", seen: true },
      { text: "PDF page 2", seen: false },
    ]);
  });

  it.each<Outcome>(["can't load", "can't draw"])(
    "shows the next page, with react-pdf's error, when it %s",
    async (outcome) => {
      outcomes.set(2, outcome);
      const turnTo = renderViewer();
      await screen.findByText("Page 1 of 3");

      turnTo(2);

      expect(pages()).toEqual([{ text: "PDF page 2", seen: true }]);
    },
  );
});
