import { QueryClientProvider, useQuery, type QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GameRead } from "@/api/types";
import { gameQuery, gamesQuery } from "@/features/games/api/queries";
import { DeleteGameDialog } from "@/features/games/components/delete-game-dialog";
import { gameRulebooksQuery } from "@/features/rulebooks/api/queries";
import { createTestQueryClient } from "@/lib/query-client";
import { games } from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { url } from "@/mocks/responses";
import { server } from "@/mocks/server";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

function fixtureGame(name: string): GameRead {
  return games.find((game) => game.name === name)!;
}

/** The queries the game's page keeps active around the dialog: the game and the games list. */
function PageQueries({ gameId }: { gameId: number }) {
  useQuery(gameQuery(gameId));
  useQuery(gamesQuery());
  return null;
}

/** Render the dialog's button for a game among its page's queries, once they've loaded. */
async function renderDialog(name: string, expansionCount = 0) {
  const client = createTestQueryClient();
  const game = fixtureGame(name);
  render(
    <QueryClientProvider client={client}>
      <PageQueries gameId={game.id} />
      <DeleteGameDialog game={game} expansionCount={expansionCount} />
    </QueryClientProvider>,
  );
  for (const { queryKey } of [gameQuery(game.id), gamesQuery()]) {
    await waitFor(() => expect(client.getQueryState(queryKey)?.status).toBe("success"));
  }
  return client;
}

async function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  return screen.findByRole("alertdialog");
}

/** The dialog's sentence on what goes with the game, once its rulebooks have loaded. */
async function consequences(dialog: HTMLElement, client: QueryClient, gameId: number) {
  await waitFor(() =>
    expect(client.getQueryState(gameRulebooksQuery(gameId).queryKey)?.status).toBe("success"),
  );
  return within(dialog).getByText(/This can't be undone/).textContent;
}

beforeEach(() => {
  push.mockReset();
});

describe("DeleteGameDialog", () => {
  it("asks about the game by name", async () => {
    await renderDialog("Azul");

    const dialog = await openDialog();

    expect(within(dialog).getByRole("heading", { name: "Delete Azul?" })).toBeInTheDocument();
  });

  it.each([
    [
      "two rulebooks and expansions",
      "Catan",
      1,
      "Its 2 rulebooks are deleted with it. Its expansions stay in your library, without a base " +
        "game. This can't be undone.",
    ],
    [
      "one rulebook",
      "Catan: Seafarers",
      0,
      "Its rulebook is deleted with it. This can't be undone.",
    ],
    ["no rulebooks", "Pandemic", 0, "This can't be undone."],
  ])("says what goes with a game with %s", async (_case, name, expansionCount, expected) => {
    const client = await renderDialog(name, expansionCount);

    const dialog = await openDialog();

    expect(await consequences(dialog, client, fixtureGame(name).id)).toBe(expected);
  });

  it("says any rulebooks go with it before they've loaded", async () => {
    server.use(rulebookHandlers.listForGame.loading);
    await renderDialog("Pandemic");

    const dialog = await openDialog();

    expect(within(dialog).getByText(/This can't be undone/).textContent).toBe(
      "Any rulebooks it has are deleted with it. This can't be undone.",
    );
  });

  it("deletes the game, drops it from the cached list and goes back to the games", async () => {
    let deleted: string | undefined;
    server.use(
      http.delete(url("/games/:gameId"), ({ params }) => {
        deleted = String(params.gameId);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const client = await renderDialog("Azul");
    const dialog = await openDialog();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    let fetchingWhenLeaving: number | undefined;
    push.mockImplementation(() => {
      fetchingWhenLeaving = client.isFetching();
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/games"));
    expect(deleted).toBe("3");
    expect(client.getQueryData(gamesQuery().queryKey)?.map((game) => game.name)).toEqual([
      "Catan",
      "Catan: Seafarers",
      "Pandemic",
    ]);
    // Out of date, so each refetches when it's next shown, but none is refetched from this
    // page: the game's own queries would ask for a game that's gone.
    for (const { queryKey } of [gameQuery(3), gamesQuery(), gameRulebooksQuery(3)]) {
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
    }
    expect(fetchingWhenLeaving).toBe(0);
  });

  it("can't be sent twice while the first is on its way", async () => {
    server.use(gameHandlers.delete.loading);
    await renderDialog("Azul");
    const dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("button", { name: "Deleting…" })).toBeDisabled();
  });

  it("sends nothing when cancelled", async () => {
    let deletes = 0;
    server.use(
      http.delete(url("/games/:gameId"), () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderDialog("Azul");
    const dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(deletes).toBe(0);
    expect(push).not.toHaveBeenCalled();
  });

  it("says why the delete failed and stays, with no error when opened again", async () => {
    server.use(gameHandlers.delete.unreachable);
    await renderDialog("Azul");
    let dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Can't reach the backend");
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    dialog = await openDialog();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });
});
