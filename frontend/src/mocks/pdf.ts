/**
 * How long a story waits for pdf.js to open a mock PDF, or fail to: under a second alone, but
 * over 10 seconds at times when every story runs at once. The story project's `testTimeout`
 * (`vitest.config.mts`) leaves room for it.
 */
export const PDF_OPEN_TIMEOUT_MS = 20_000;

/** Escape a PDF string's special characters, and replace non-ASCII ones, so one char is one byte. */
function pdfText(text: string): string {
  return text.replace(/[\\()]/g, (char) => `\\${char}`).replace(/[^\x20-\x7e]/g, "?");
}

/**
 * A small, valid PDF with `pageCount` pages, each saying its title and page number, for the file
 * endpoint's mock: the PDF viewer can open it and jump to a cited page.
 */
export function samplePdf(title: string, pageCount: number): Uint8Array<ArrayBuffer> {
  // Objects 1 to 3 are the catalog, the page tree and the font; then a page and its text for each.
  const pageIds = Array.from({ length: pageCount }, (_, index) => 4 + index * 2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [index, id] of pageIds.entries()) {
    const text = `BT /F1 24 Tf 72 700 Td (${pdfText(title)}, page ${index + 1}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    );
  }

  // The cross-reference table gives each object's byte offset; every character here is one byte.
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return new TextEncoder().encode(pdf);
}
