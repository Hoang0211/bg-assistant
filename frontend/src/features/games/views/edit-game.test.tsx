import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GameUpdate } from "@/api/types";
import { gameQuery } from "@/features/games/api/queries";
import { EditGame } from "@/features/games/views/edit-game";
import { gameRulebooksQuery } from "@/features/rulebooks/api/queries";
import { createTestQueryClient } from "@/lib/query-client";
import { gameHandlers } from "@/mocks/games";
import { url } from "@/mocks/responses";
import { server } from "@/mocks/server";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const CATAN = 1;
const SEAFARERS = 2;
const AZUL = 3;

function renderPage(gameId: number) {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <EditGame gameId={gameId} />
    </QueryClientProvider>,
  );
  return client;
}

function save() {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

beforeEach(() => {
  push.mockReset();
});

describe("EditGame", () => {
  it("fills in the game", async () => {
    renderPage(CATAN);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Edit Catan" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Catan");
    expect(screen.getByLabelText("Publisher")).toHaveValue("Kosmos");
  });

  it("saves the changes, updates what's cached and goes back to the game", async () => {
    let sent: { path: string; body: GameUpdate } | undefined;
    server.use(
      // Answers nothing, so the default mock answers after it.
      http.patch<{ gameId: string }, GameUpdate>(url("/games/:gameId"), async ({ request }) => {
        sent = { path: new URL(request.url).pathname, body: await request.clone().json() };
      }),
    );
    const client = renderPage(CATAN);
    // A rulebook list on another page, which shows the game's name.
    await client.prefetchQuery(gameRulebooksQuery(CATAN));

    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Catan 5th" } });
    save();

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/games/${CATAN}`));
    expect(sent?.path).toBe("/api/games/1");
    expect(sent?.body).toMatchObject({ name: "Catan 5th", publisher: "Kosmos" });
    expect(client.getQueryData(gameQuery(CATAN).queryKey)?.name).toBe("Catan 5th");
    expect(client.getQueryState(gameRulebooksQuery(CATAN).queryKey)?.isInvalidated).toBe(true);
  });

  it("asks the lists for the games again after a save", async () => {
    let listRequests = 0;
    server.use(
      http.get(url("/games"), () => {
        listRequests += 1;
      }),
    );
    renderPage(CATAN);
    await screen.findByLabelText("Name");
    expect(listRequests).toBe(1);

    save();

    await waitFor(() => expect(push).toHaveBeenCalled());
    await waitFor(() => expect(listRequests).toBe(2));
  });

  it("can't make a game with expansions an expansion", async () => {
    renderPage(CATAN);

    expect(await screen.findByRole("checkbox", { name: "This is an expansion" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("lets an expansion change its base game", async () => {
    renderPage(SEAFARERS);

    expect(
      await screen.findByRole("checkbox", { name: "This is an expansion" }),
    ).not.toHaveAttribute("aria-disabled");
    expect(screen.getByLabelText("Base game")).toHaveValue(String(CATAN));
  });

  it("doesn't offer a game as its own base game", async () => {
    renderPage(AZUL);

    fireEvent.click(await screen.findByRole("checkbox", { name: "This is an expansion" }));

    const choices = within(screen.getByLabelText("Base game")).getAllByRole("option");
    expect(choices.map((option) => option.textContent)).toEqual([
      "Not in your library",
      "Catan",
      "Pandemic",
    ]);
  });

  it("says why a save was refused, and stays", async () => {
    server.use(gameHandlers.update.ruleViolation);
    renderPage(CATAN);
    await screen.findByLabelText("Name");

    save();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "a game with expansions cannot become an expansion",
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("waits for the library as well as the game", async () => {
    server.use(gameHandlers.list.loading);
    const client = renderPage(CATAN);

    await waitFor(() =>
      expect(client.getQueryState(gameQuery(CATAN).queryKey)?.status).toBe("success"),
    );
    expect(screen.getByRole("status", { name: "Loading the game" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("says the game isn't in the library", async () => {
    server.use(gameHandlers.get.notFound);
    renderPage(99);

    expect(await screen.findByText("This game isn't in your library")).toBeInTheDocument();
  });

  it.each([
    ["the game", gameHandlers.get.unreachable],
    ["the library", gameHandlers.list.unreachable],
  ])("shows why %s couldn't load, and tries again", async (_case, failing) => {
    server.use(failing);
    renderPage(CATAN);

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this game");
    server.resetHandlers();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByLabelText("Name")).toHaveValue("Catan");
  });

  it.each([
    ["the game", gameHandlers.get.unreachable],
    ["the library", gameHandlers.list.unreachable],
  ])("keeps the form, and what's typed, when asking for %s again fails", async (_case, failing) => {
    const client = renderPage(CATAN);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Catan 2" } });

    server.use(failing);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByLabelText("Name")).toHaveValue("Catan 2");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
