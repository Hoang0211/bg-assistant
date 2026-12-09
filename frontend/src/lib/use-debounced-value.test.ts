import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDebouncedValue } from "@/lib/use-debounced-value";

afterEach(() => {
  vi.useRealTimers();
});

describe("useDebouncedValue", () => {
  it("gives the first value at once", () => {
    const { result } = renderHook(() => useDebouncedValue("cat", 300));

    expect(result.current).toBe("cat");
  });

  it("gives a new value only once it has stayed the same for the delay", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useDebouncedValue(value, 300), {
      initialProps: { value: "c" },
    });

    rerender({ value: "ca" });
    act(() => vi.advanceTimersByTime(200));
    rerender({ value: "cat" });
    act(() => vi.advanceTimersByTime(299));
    expect(result.current).toBe("c");

    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe("cat");
  });
});
