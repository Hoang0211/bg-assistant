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

/** Each link marked current, with how: `aria-current` is "page" or "true". */
function currentLinks(nav: ReturnType<typeof renderAt>) {
  return nav
    .getAllByRole("link")
    .filter((link) => link.hasAttribute("aria-current"))
    .map((link) => [link.textContent, link.getAttribute("aria-current")]);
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
    ["/games", "Games"],
    ["/rulebooks", "Rulebooks"],
  ])("marks the section on its own page %s as the current page", (pathname, section) => {
    const nav = renderAt(pathname);

    expect(currentLinks(nav)).toEqual([[section, "page"]]);
  });

  it.each([
    ["/chat", "Chat"],
    ["/chat/12", "Chat"],
    ["/games/3/edit", "Games"],
  ])("marks the section of %s as current, but not as the current page", (pathname, section) => {
    const nav = renderAt(pathname);

    expect(currentLinks(nav)).toEqual([[section, "true"]]);
  });

  it("marks no section on a page outside them", () => {
    const nav = renderAt("/no-such-page");

    expect(currentLinks(nav)).toEqual([]);
  });
});
