import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WebSources } from "@/features/chat/components/web-sources";

describe("WebSources", () => {
  it("links to each page, opening in a new tab", () => {
    render(
      <WebSources
        pages={[
          { title: "Catan FAQ", url: "https://example.com/faq" },
          { title: "Errata", url: "https://example.com/errata" },
        ]}
      />,
    );

    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://example.com/faq",
      "https://example.com/errata",
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
    }
  });
});
