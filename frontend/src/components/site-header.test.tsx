import { render, screen, within } from "@testing-library/react";
import { usePathname } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { SiteHeader } from "@/components/site-header";

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));

function renderAt(pathname: string) {
  vi.mocked(usePathname).mockReturnValue(pathname);
  render(<SiteHeader />);
  return within(screen.getByRole("navigation", { name: "Main" }));
}

describe("SiteHeader", () => {
  it("links each section to its page", () => {
    const nav = renderAt("/");

    expect(nav.getByRole("link", { name: "Games" })).toHaveAttribute("href", "/games");
    expect(nav.getByRole("link", { name: "Rulebooks" })).toHaveAttribute("href", "/rulebooks");
    expect(nav.getByRole("link", { name: "Chat" })).toHaveAttribute("href", "/");
  });

  it.each([
    ["/", "Chat"],
    ["/chat/12", "Chat"],
    ["/games", "Games"],
    ["/games/3/edit", "Games"],
    ["/rulebooks", "Rulebooks"],
  ])("marks the section of %s as the current page", (pathname, section) => {
    const nav = renderAt(pathname);

    const current = nav.getAllByRole("link", { current: "page" });
    expect(current.map((link) => link.textContent)).toEqual([section]);
  });

  it("marks no section on a page outside them", () => {
    const nav = renderAt("/no-such-page");

    expect(nav.queryAllByRole("link", { current: "page" })).toEqual([]);
  });
});
