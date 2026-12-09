import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { GenresInput } from "@/features/games/components/genres-input";

/** The input holding its own genres, as the form does. */
function Harness({
  initial = [],
  suggestions = [],
}: {
  initial?: string[];
  suggestions?: string[];
}) {
  const [genres, setGenres] = useState(initial);
  return (
    <GenresInput
      aria-label="Genres field"
      value={genres}
      onChange={setGenres}
      suggestions={suggestions}
    />
  );
}

function field() {
  return screen.getByRole("combobox", { name: "Genres field" });
}

/** Type into the field, then press `key`; whether the key's default action still happens. */
function type(text: string, key?: string): boolean {
  fireEvent.change(field(), { target: { value: text } });
  return key ? fireEvent.keyDown(field(), { key }) : true;
}

function genres() {
  const list = screen.queryByRole("list", { name: "Genres" });
  return list
    ? within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    : [];
}

describe("GenresInput", () => {
  it("adds a genre on Enter, as the backend stores it, without sending the form", () => {
    render(<Harness />);

    const keyDefault = type("  Deck Building ", "Enter");

    expect(genres()).toEqual(["deck building"]);
    expect(field()).toHaveValue("");
    // Cancelled, so Enter doesn't send the form the field is in.
    expect(keyDefault).toBe(false);
  });

  it("adds a genre on a comma, which doesn't stay in the field", () => {
    render(<Harness />);

    const keyDefault = type("family", ",");

    expect(genres()).toEqual(["family"]);
    expect(field()).toHaveValue("");
    expect(keyDefault).toBe(false);
  });

  it("adds what's left in the field when it's left", () => {
    render(<Harness />);

    type("family");
    fireEvent.blur(field());

    expect(genres()).toEqual(["family"]);
  });

  it("adds each of several genres pasted with commas, once each", () => {
    render(<Harness initial={["family"]} />);

    type("Strategy, , family,strategy", "Enter");

    expect(genres()).toEqual(["family", "strategy"]);
  });

  it("adds nothing for an empty field", () => {
    render(<Harness />);

    type("  ", "Enter");

    expect(screen.queryByRole("list", { name: "Genres" })).not.toBeInTheDocument();
  });

  it("removes a genre", () => {
    render(<Harness initial={["family", "strategy"]} />);

    fireEvent.click(screen.getByRole("button", { name: "Remove family" }));

    expect(genres()).toEqual(["strategy"]);
  });

  it("suggests the genres it doesn't have yet", () => {
    render(<Harness initial={["family"]} suggestions={["abstract", "family", "strategy"]} />);

    const list = document.getElementById(field().getAttribute("list")!)!;
    const options = [...list.querySelectorAll("option")].map((option) => option.value);
    expect(options).toEqual(["abstract", "strategy"]);
  });
});
