import { describe, expect, it } from "vitest";
import { fileProblem, MAX_UPLOAD_MB } from "@/features/rulebooks/utils/uploads";

function pdf(name = "rules.pdf", type = "application/pdf") {
  return new File(["%PDF-1.7"], name, { type });
}

/** A PDF that reports `size` bytes, without holding that many. */
function sizedPdf(size: number) {
  const file = pdf();
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("fileProblem", () => {
  it.each([
    ["a PDF", pdf()],
    ["a PDF with no type, by its name", pdf("RULES.PDF", "")],
    ["a PDF by its type, whatever its name", pdf("rules", "application/pdf")],
    ["a PDF of the largest size taken", sizedPdf(MAX_UPLOAD_MB * 1024 * 1024)],
  ])("lets %s through", (_case, file) => {
    expect(fileProblem(file)).toBeNull();
  });

  it("refuses a file that isn't a PDF", () => {
    expect(fileProblem(pdf("notes.txt", "text/plain"))).toBe("Not a PDF.");
  });

  it("refuses a PDF over the largest size", () => {
    expect(fileProblem(sizedPdf(MAX_UPLOAD_MB * 1024 * 1024 + 1))).toBe(
      "Over 50 MB, the largest rulebook the app takes.",
    );
  });
});
