import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import { ErrorAlert } from "@/components/error-alert";

describe("ErrorAlert", () => {
  it("says what failed and the error's message", () => {
    render(
      <ErrorAlert
        title="Couldn't load the games"
        error={new ApiError(503, { detail: "the database is unreachable" })}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the games");
    expect(alert).toHaveTextContent("the database is unreachable");
  });

  it("tries again when its button is pressed", () => {
    const retry = vi.fn();
    render(<ErrorAlert title="Couldn't load the games" error={new Error()} onRetry={retry} />);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(retry).toHaveBeenCalledOnce();
  });

  it("offers no button without a way to try again", () => {
    render(<ErrorAlert title="Couldn't load the games" error={new Error()} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
