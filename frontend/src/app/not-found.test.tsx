import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import NotFound from "@/app/not-found";

describe("NotFound", () => {
  it("says the page doesn't exist and links back to the chat and the games", () => {
    render(<NotFound />);

    expect(screen.getByRole("heading", { name: "This page doesn't exist" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start a chat" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Go to games" })).toHaveAttribute("href", "/games");
  });
});
