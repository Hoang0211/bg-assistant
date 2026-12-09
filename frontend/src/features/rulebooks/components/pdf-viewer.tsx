"use client";

import { ChevronLeft, ChevronRight, CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

// Set here, where the PDF is drawn: react-pdf's own default would win if it were set elsewhere.
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

/** The width of the element `ref` points to, kept up to date as it changes. */
function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState<number>();
  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      // A hidden element, such as a tab not shown, keeps the width it had, so the page it shows
      // isn't drawn again at no width.
      if (entry.contentRect.width > 0) {
        setWidth(entry.contentRect.width);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

const pageLoading = <Skeleton className="aspect-3/4 w-full" />;

/**
 * A PDF, one page at a time at the width it's given, with Previous and Next. `page` is the page
 * to show, kept within the PDF's pages; `onPageChange` asks for another. pdf.js loads only the
 * parts of the file it needs, when the server answers range requests.
 */
export function PdfViewer({
  url,
  page,
  onPageChange,
}: {
  url: string;
  page: number;
  onPageChange: (page: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const width = useWidth(container);
  const [pageCount, setPageCount] = useState<number>();
  const shown = pageCount ? Math.min(page, pageCount) : page;
  // The page last drawn. While the next is being drawn, out of sight, this one stays on screen,
  // so a page turn never shows a blank page.
  const [drawn, setDrawn] = useState<number>();
  const turning = drawn !== undefined && drawn !== shown;

  return (
    <div ref={container} className="space-y-3">
      {pageCount && (
        <nav aria-label="Pages" className="flex items-center justify-between gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={shown <= 1}
            onClick={() => onPageChange(shown - 1)}
          >
            <ChevronLeft aria-hidden="true" />
            Previous
          </Button>
          <span className="text-sm" aria-live="polite">
            Page {shown} of {pageCount}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={shown >= pageCount}
            onClick={() => onPageChange(shown + 1)}
          >
            Next
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      )}
      <Document
        // Shows `loading` and `error` itself, rather than through Suspense and an error
        // boundary; its pages inherit this.
        suspense={false}
        file={url}
        onLoadSuccess={({ numPages }) => setPageCount(numPages)}
        loading={pageLoading}
        error={
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>Couldn&apos;t open the PDF</AlertTitle>
            <AlertDescription>
              Check that the backend is running, then reload the page.
            </AlertDescription>
          </Alert>
        }
        className="relative overflow-hidden rounded-lg border"
      >
        {/* Drawn once the page count is known, so the page asked for is always in the PDF. */}
        {width &&
          pageCount &&
          (turning ? [drawn, shown] : [shown]).map((number) => (
            <div
              key={number}
              // The next page, drawn under the last until it's ready.
              className={turning && number === shown ? "invisible absolute inset-x-0 top-0" : ""}
            >
              <Page
                pageNumber={number}
                width={width}
                loading={pageLoading}
                renderAnnotationLayer={false}
                onRenderSuccess={() => setDrawn(number)}
                // A page that can't be loaded or drawn ends the turn too, showing react-pdf's
                // error in place of the last page.
                onLoadError={() => setDrawn(number)}
                onRenderError={() => setDrawn(number)}
              />
            </div>
          ))}
      </Document>
    </div>
  );
}
