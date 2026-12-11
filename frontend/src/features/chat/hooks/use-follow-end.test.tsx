import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useFollowEnd } from "@/features/chat/hooks/use-follow-end";

// jsdom lays nothing out, so the area's size is set by hand: 2000 px of messages in 600 px.
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { value: 2000, configurable: true });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { value: 600, configurable: true });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
  Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
});

function Messages({ count }: { count: number }) {
  const { ref, atEnd, scrollToEnd } = useFollowEnd<HTMLDivElement>();
  return (
    <>
      <div ref={ref} data-testid="area">
        {count} messages
      </div>
      <button onClick={scrollToEnd}>{atEnd ? "at end" : "scrolled up"}</button>
    </>
  );
}

function scrollTo(top: number) {
  const area = screen.getByTestId("area");
  area.scrollTop = top;
  fireEvent.scroll(area);
}

describe("useFollowEnd", () => {
  it("scrolls to the end after each render", () => {
    const { rerender } = render(<Messages count={1} />);
    const area = screen.getByTestId("area");
    expect(area.scrollTop).toBe(2000);

    area.scrollTop = 1400; // the user's last place: at the end, before the messages grew
    rerender(<Messages count={2} />);

    expect(area.scrollTop).toBe(2000);
    expect(screen.getByRole("button")).toHaveTextContent("at end");
  });

  it("stays where the user scrolled up to, until they scroll back down", () => {
    const { rerender } = render(<Messages count={1} />);

    scrollTo(500);
    rerender(<Messages count={2} />);
    expect(screen.getByTestId("area").scrollTop).toBe(500);
    expect(screen.getByRole("button")).toHaveTextContent("scrolled up");

    scrollTo(1350); // within 64 px of the end
    rerender(<Messages count={3} />);
    expect(screen.getByTestId("area").scrollTop).toBe(2000);
    expect(screen.getByRole("button")).toHaveTextContent("at end");
  });

  it("goes back to the end and follows it again when asked", () => {
    const { rerender } = render(<Messages count={1} />);
    scrollTo(500);

    act(() => screen.getByRole("button").click());
    expect(screen.getByTestId("area").scrollTop).toBe(2000);

    screen.getByTestId("area").scrollTop = 1400;
    rerender(<Messages count={2} />);
    expect(screen.getByTestId("area").scrollTop).toBe(2000);
  });
});
