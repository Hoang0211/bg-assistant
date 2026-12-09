import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INGEST_POLL_MS } from "@/features/rulebooks/utils/status";
import { RulebookLibrary } from "@/features/rulebooks/views/rulebook-library";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

function renderLibrary() {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <RulebookLibrary />
    </QueryClientProvider>,
  );
  return client;
}

/** How many times the library's rulebooks are asked for from now on. */
function countListRequests() {
  const count = { value: 0 };
  server.events.on("request:start", ({ request }) => {
    if (request.method === "GET" && new URL(request.url).pathname === "/api/rulebooks") {
      count.value += 1;
    }
  });
  return count;
}

afterEach(() => {
  server.events.removeAllListeners();
  vi.useRealTimers();
});

describe("RulebookLibrary", () => {
  it("lists every rulebook in the backend's order, each with its game and a Move button", async () => {
    renderLibrary();

    const list = await screen.findByRole("list", { name: "Rulebooks" });
    const names = within(list)
      .getAllByRole("listitem")
      .map((item) =>
        within(item)
          .getAllByRole("link")
          .map((link) => link.textContent),
      );
    expect(names).toEqual([
      ["azul-rules.pdf", "Azul"],
      ["azul-summary.pdf", "Azul"],
      ["catan-almanac.pdf", "Catan"],
      ["catan-rules.pdf", "Catan"],
      ["seafarers-rules.pdf", "Catan: Seafarers"],
    ]);
    expect(within(list).getByRole("button", { name: "Move catan-rules.pdf" })).toBeInTheDocument();
  });

  it("says there are none yet, pointing to the games", async () => {
    server.use(rulebookHandlers.listAll.empty);
    renderLibrary();

    expect(await screen.findByText("No rulebooks yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Games" })).toHaveAttribute("href", "/games");
  });

  it("shows it's loading", () => {
    server.use(rulebookHandlers.listAll.loading);
    renderLibrary();

    expect(screen.getByRole("status", { name: "Loading the rulebooks" })).toBeInTheDocument();
  });

  it("shows why the rulebooks couldn't load, and tries again", async () => {
    server.use(rulebookHandlers.listAll.unreachable);
    renderLibrary();

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the rulebooks");
    server.resetHandlers();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("list", { name: "Rulebooks" })).toBeInTheDocument();
  });

  it("keeps showing the rulebooks when asking for them again fails", async () => {
    const client = renderLibrary();
    await screen.findByRole("list", { name: "Rulebooks" });

    server.use(rulebookHandlers.listAll.unreachable);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByRole("list", { name: "Rulebooks" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks again every few seconds while a rulebook is being ingested", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requests = countListRequests();
    renderLibrary();
    // The fixtures have a rulebook waiting and one being parsed.
    await screen.findByText("Parsing");
    expect(requests.value).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(INGEST_POLL_MS));

    expect(requests.value).toBe(2);
  });
});
