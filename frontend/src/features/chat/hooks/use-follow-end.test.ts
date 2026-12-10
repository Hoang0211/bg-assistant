import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useFollowEnd } from "@/features/chat/hooks/use-follow-end";

// jsdom lays nothing out and has no scrolling element, so the page's size is set by hand: 2000 px
// of content in a 600 px window.
const page = document.documentElement;

beforeEach(() => {
  Object.defineProperty(document, "scrollingElement", { value: page, configurable: true });
  Object.defineProperty(page, "scrollHeight", { value: 2000, configurable: true });
  Object.defineProperty(page, "clientHeight", { value: 600, configurable: true });
  page.scrollTop = 0;
});

afterEach(() => {
  Reflect.deleteProperty(document, "scrollingElement");
  Reflect.deleteProperty(page, "scrollHeight");
  Reflect.deleteProperty(page, "clientHeight");
});

function scrollTo(top: number) {
  page.scrollTop = top;
  window.dispatchEvent(new Event("scroll"));
}

describe("useFollowEnd", () => {
  it("scrolls to the bottom of the page after each render", () => {
    const { rerender } = renderHook(() => useFollowEnd());
    expect(page.scrollTop).toBe(2000);

    page.scrollTop = 1400; // the user's last place: at the bottom, before the page grew
    rerender();

    expect(page.scrollTop).toBe(2000);
  });

  it("stays where the user scrolled up to, until they scroll back down", () => {
    const { rerender } = renderHook(() => useFollowEnd());

    scrollTo(500);
    rerender();
    expect(page.scrollTop).toBe(500);

    scrollTo(1350); // within 64 px of the bottom
    rerender();
    expect(page.scrollTop).toBe(2000);
  });
});
