import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GameDetail } from "@/features/games/views/game-detail";
import { createTestQueryClient } from "@/lib/query-client";
import { gameHandlers } from "@/mocks/games";
import { server } from "@/mocks/server";

// The delete dialog on the page navigates after a delete.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const CATAN = 1;
const SEAFARERS = 2;
const AZUL = 3;
const PANDEMIC = 4;

function renderGame(gameId: number) {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <GameDetail gameId={gameId} />
    </QueryClientProvider>,
  );
  return client;
}

describe("GameDetail", () => {
  it("shows the game's facts, publisher, genres and description", async () => {
    renderGame(CATAN);

    expect(await screen.findByRole("heading", { level: 1, name: "Catan" })).toBeInTheDocument();
    expect(screen.getByText("3–4 players · 60–120 min · Age 10+")).toBeInTheDocument();
    expect(screen.getByText("Published by Kosmos in 1995")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Genres" })).toHaveTextContent("strategytrading");
    expect(screen.getByText(/Settle an island/)).toBeInTheDocument();
  });

  it("leaves out what isn't known about the game", async () => {
    renderGame(PANDEMIC);

    await screen.findByRole("heading", { level: 1, name: "Pandemic" });
    // Pandemic has no publisher, year or description: its facts are its only paragraph, outside
    // the sections below them.
    expect(screen.queryByText(/Published/)).not.toBeInTheDocument();
    const paragraphs = [...screen.getByRole("article").querySelectorAll("p")].filter(
      (paragraph) => !paragraph.closest("section"),
    );
    expect(paragraphs).toHaveLength(1);
  });

  it("shows the game's rulebooks", async () => {
    renderGame(CATAN);

    const section = await screen.findByRole("region", { name: "Rulebooks" });

    expect(await within(section).findByRole("link", { name: "catan-rules.pdf" })).toHaveAttribute(
      "href",
      "/rulebooks/1",
    );
  });

  it("links to the game's edit page", async () => {
    renderGame(CATAN);

    expect(await screen.findByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      "/games/1/edit",
    );
  });

  it("lists a base game's expansions, each linking to its page", async () => {
    renderGame(CATAN);

    const section = await screen.findByRole("region", { name: "Expansions" });

    expect(within(section).getByRole("link", { name: "Catan: Seafarers" })).toHaveAttribute(
      "href",
      "/games/2",
    );
  });

  it("shows no expansions for a game without any", async () => {
    renderGame(AZUL);

    await screen.findByRole("heading", { level: 1, name: "Azul" });
    expect(screen.queryByRole("region", { name: "Expansions" })).not.toBeInTheDocument();
  });

  it("links an expansion to its base game", async () => {
    renderGame(SEAFARERS);

    const link = await screen.findByRole("link", { name: "Catan" });

    expect(link).toHaveAttribute("href", "/games/1");
    expect(link.parentElement).toHaveTextContent(/^Expansion · Catan$/);
  });

  it("shows a placeholder for the base game's name while the games list loads", async () => {
    server.use(gameHandlers.list.loading);
    renderGame(SEAFARERS);

    await screen.findByRole("heading", { level: 1, name: "Catan: Seafarers" });

    expect(screen.getByText("loading").parentElement).toHaveTextContent(/^Expansion · loading$/);
  });

  it("says the game isn't in the library when there's no such game", async () => {
    server.use(gameHandlers.get.notFound);
    renderGame(99);

    expect(await screen.findByText("This game isn't in your library")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to games" })).toHaveAttribute("href", "/games");
  });

  it("shows a placeholder while the game loads", () => {
    server.use(gameHandlers.get.loading);
    renderGame(CATAN);

    expect(screen.getByRole("status", { name: "Loading the game" })).toBeInTheDocument();
  });

  it("says why the game couldn't load, and loads it again when asked", async () => {
    server.use(gameHandlers.get.unreachable);
    renderGame(CATAN);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load this game");
    server.use(gameHandlers.get.ok);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Catan" })).toBeInTheDocument();
  });

  it("keeps showing the game when asking for it again fails", async () => {
    const client = renderGame(CATAN);
    await screen.findByRole("heading", { level: 1, name: "Catan" });

    server.use(gameHandlers.get.unreachable);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByRole("heading", { level: 1, name: "Catan" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says the game is gone when asking for it again finds it deleted, as after Back", async () => {
    const client = renderGame(CATAN);
    await screen.findByRole("heading", { level: 1, name: "Catan" });

    server.use(gameHandlers.get.notFound);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByText("This game isn't in your library")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: "Catan" })).not.toBeInTheDocument();
  });

  it("tells its delete dialog that a base game's expansions stay", async () => {
    renderGame(CATAN);
    await screen.findByRole("region", { name: "Expansions" });

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Its expansions stay in your library, without a base game.",
    );
  });
});
