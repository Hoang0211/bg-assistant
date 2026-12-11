import { useEffect, useRef, useState } from "react";

// How close to the end of the area counts as at the end, in pixels.
const AT_END_PX = 64;

/**
 * Keep a chat's messages at their end: after each render the area given `ref` scrolls to the very
 * end while the user is there, so a reply stays in view as it's written. Once they scroll up to
 * read, it stays where they put it until they scroll back down or call `scrollToEnd`. `atEnd` says
 * whether it's following.
 */
export function useFollowEnd<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [atEnd, setAtEnd] = useState(true);

  useEffect(() => {
    const area = ref.current;
    if (!area) {
      return;
    }
    const onScroll = () =>
      setAtEnd(area.scrollHeight - area.scrollTop - area.clientHeight <= AT_END_PX);
    area.addEventListener("scroll", onScroll, { passive: true });
    return () => area.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const area = ref.current;
    if (atEnd && area) {
      area.scrollTop = area.scrollHeight;
    }
  });

  return { ref, atEnd, scrollToEnd: () => setAtEnd(true) };
}
