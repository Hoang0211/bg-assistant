import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PageError from "@/app/error";

describe("PageError", () => {
  it("says the page couldn't be shown and tries it again when asked", () => {
    const retry = vi.fn();
    render(<PageError error={new Error("boom")} retry={retry} />);

    expect(screen.getByRole("alert")).toHaveTextContent("This page couldn't be shown");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(retry).toHaveBeenCalledOnce();
  });
});
