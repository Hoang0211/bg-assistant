import { describe, expect, it } from "vitest";
import { samplePdf } from "@/mocks/pdf";

function pdfText(title: string, pageCount: number) {
  return new TextDecoder().decode(samplePdf(title, pageCount));
}

describe("samplePdf", () => {
  it("points each cross-reference entry at its object", () => {
    const pdf = pdfText("catan-rules.pdf", 3);

    const xrefOffset = Number(pdf.match(/startxref\n(\d+)\n%%EOF\n$/)?.[1]);
    expect(pdf.slice(xrefOffset)).toMatch(/^xref\n0 10\n/);
    const offsets = [...pdf.slice(xrefOffset).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) =>
      Number(match[1]),
    );
    // The catalog, the page tree and the font, then a page and its text for each of the 3 pages.
    expect(offsets).toHaveLength(9);
    offsets.forEach((offset, index) => {
      expect(pdf.slice(offset)).toMatch(new RegExp(`^${index + 1} 0 obj\\n`));
    });
  });

  it("gives each page's text stream its exact length", () => {
    const pdf = pdfText("catan-rules.pdf", 2);

    const streams = [...pdf.matchAll(/<< \/Length (\d+) >>\nstream\n([^\n]*)\nendstream/g)];
    expect(streams).toHaveLength(2);
    for (const [, length, text] of streams) {
      expect(text).toHaveLength(Number(length));
    }
  });

  it("has the asked number of pages, each saying its title and number", () => {
    const pdf = pdfText("Catan (base) rules.pdf", 16);

    expect(pdf).toContain("/Count 16 >>");
    expect(pdf).toContain("(Catan \\(base\\) rules.pdf, page 16) Tj");
  });

  it("keeps every character one byte, so the offsets hold for any title", () => {
    const pdf = samplePdf("Ünïcode régles.pdf", 1);

    expect(new TextDecoder().decode(pdf)).toContain("(?n?code r?gles.pdf, page 1) Tj");
  });
});
