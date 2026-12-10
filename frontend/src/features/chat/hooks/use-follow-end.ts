import { useEffect, useRef } from "react";

// How close to the bottom of the page counts as at the bottom, in pixels.
const AT_END_PX = 64;

/**
 * Keep a chat's page at its bottom: after each render it scrolls to the very end while the user
 * is there, so a reply stays in view as it's written. Once they scroll up to read, it leaves the
 * page where they put it, until they scroll back down.
 */
export function useFollowEnd() {
  const following = useRef(true);

  useEffect(() => {
    function onScroll() {
      const page = document.scrollingElement;
      if (page) {
        following.current = page.scrollHeight - page.scrollTop - page.clientHeight <= AT_END_PX;
      }
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const page = document.scrollingElement;
    if (following.current && page) {
      // The whole page, not just the last message, so the box for the next message below it
      // shows too, and the page is still at its bottom for the check above.
      page.scrollTop = page.scrollHeight;
    }
  });
}
