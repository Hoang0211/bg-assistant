import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameRead } from "@/api/types";
import { GameList, SEARCH_DELAY_MS } from "@/features/games/views/game-list";
import { createTestQueryClient } from "@/lib/query-client";
import { games } from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";
import { staysLoading, url } from "@/mocks/responses";
import { server } from "@/mocks/server";

function renderList() {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <GameList />
    </QueryClientProvider>,
  );
  return client;
}

/** The list's games, once loaded, as each card's link. */
async function gameLinks() {
  const list = await screen.findByRole("list", { name: "Games" });
  return within(list)
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);
}

/** The card of the game with this name. */
async function card(name: string) {
  const link = await screen.findByRole("link", { name });
  return link.closest("li")!;
}

function typeSearch(text: string) {
  fireEvent.change(screen.getByRole("searchbox", { name: "Search by name" }), {
    target: { value: text },
  });
}

afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
});

describe("GameList", () => {
  it("lists every game in name order, each linking to its page", async () => {
    renderList();

    expect(await gameLinks()).toEqual([
      ["Azul", "/games/3"],
      ["Catan", "/games/1"],
      ["Catan: Seafarers", "/games/2"],
      ["Pandemic", "/games/4"],
    ]);
  });

  it("names an expansion's base game", async () => {
    renderList();

    expect(await card("Catan: Seafarers")).toHaveTextContent("Expansion · Catan");
  });

  it("shows a placeholder for a base game's name when a search answers before the full list", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // The full list, which has the base games' names, never finishes; a search answers at once.
    server.use(
      http.get(url("/games"), ({ request }) =>
        new URL(request.url).searchParams.has("q")
          ? HttpResponse.json<GameRead[]>(games.filter((game) => game.is_expansion))
          : staysLoading()({ request }),
      ),
    );
    renderList();

    typeSearch("seafarers");
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    expect(await card("Catan: Seafarers")).toHaveTextContent("Expansion · loading");
  });

  it("names an expansion's base game when a search leaves the base game out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderList();
    await gameLinks();

    typeSearch("seafarers");
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    await vi.waitFor(async () => expect(await gameLinks()).toHaveLength(1));
    expect(await card("Catan: Seafarers")).toHaveTextContent("Expansion · Catan");
  });

  it("searches by name only once typing stops", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const searches: (string | null)[] = [];
    server.events.on("request:start", ({ request }) => {
      searches.push(new URL(request.url).searchParams.get("q"));
    });
    renderList();
    await gameLinks();

    typeSearch("ca");
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS - 1);
    typeSearch(" CAT ");
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    await vi.waitFor(async () =>
      expect(await gameLinks()).toEqual([
        ["Catan", "/games/1"],
        ["Catan: Seafarers", "/games/2"],
      ]),
    );
    // The first load, then one search, trimmed: "ca" was replaced before it was sent.
    expect(searches).toEqual([null, "CAT"]);
  });

  it("keeps the last results on screen while a search loads", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderList();
    await gameLinks();
    server.use(gameHandlers.list.loading);

    typeSearch("cat");
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    await vi.waitFor(() =>
      expect(screen.getByRole("list", { name: "Games" })).toHaveAttribute("aria-busy", "true"),
    );
    expect(await gameLinks()).toHaveLength(4);
    expect(screen.queryByRole("status", { name: "Loading games" })).not.toBeInTheDocument();
  });

  it("says when no game matches the search", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderList();
    await gameLinks();

    typeSearch("chess");
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    expect(await screen.findByText("No games match “chess”.")).toBeInTheDocument();
  });

  it("says the library is empty, with no search box", async () => {
    server.use(gameHandlers.list.empty);
    renderList();

    expect(await screen.findByText("No games yet")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("shows a placeholder while the games load", () => {
    server.use(gameHandlers.list.loading);
    renderList();

    expect(screen.getByRole("status", { name: "Loading games" })).toBeInTheDocument();
  });

  it("says why the games couldn't load, and loads them again when asked", async () => {
    server.use(gameHandlers.list.unreachable);
    renderList();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load your games");
    expect(alert).toHaveTextContent("Can't reach the backend");
    server.use(gameHandlers.list.ok);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await gameLinks()).toHaveLength(4);
  });

  it("keeps showing the games when asking for them again fails", async () => {
    const client = renderList();
    expect(await gameLinks()).toHaveLength(4);

    server.use(gameHandlers.list.unreachable);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(await gameLinks()).toHaveLength(4);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
