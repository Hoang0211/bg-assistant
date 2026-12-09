import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gamesQuery } from "@/features/games/api/queries";
import { allRulebooksQuery, gameRulebooksQuery } from "@/features/rulebooks/api/queries";
import { MoveRulebookForm } from "@/features/rulebooks/components/move-rulebook-form";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";
import { url } from "@/mocks/responses";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

const CATAN_RULES = rulebooks.find((rulebook) => rulebook.filename === "catan-rules.pdf")!;
const SEAFARERS = 2;

/** The library's list of rulebooks, shown around the form as on the Rulebooks page. */
function LibraryList() {
  useQuery(allRulebooksQuery());
  return null;
}

function renderForm() {
  const client = createTestQueryClient();
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <LibraryList />
      <MoveRulebookForm rulebook={CATAN_RULES} onDone={onDone} />
    </QueryClientProvider>,
  );
  return { client, onDone };
}

function select() {
  return screen.getByRole("combobox", { name: "Move catan-rules.pdf to" });
}

/** The games offered, once they've loaded. */
async function choices() {
  await waitFor(() => expect(screen.getByRole("button", { name: "Move" })).toBeEnabled());
  return within(select())
    .getAllByRole("option")
    .map((option) => option.textContent);
}

function moveTo(gameId: number) {
  fireEvent.change(select(), { target: { value: String(gameId) } });
  fireEvent.click(screen.getByRole("button", { name: "Move" }));
}

/** The PATCH requests sent from now on, each as its path and body. */
function sentPatches() {
  const patches: [string, unknown][] = [];
  server.events.on("request:start", async ({ request }) => {
    if (request.method === "PATCH") {
      patches.push([new URL(request.url).pathname, await request.clone().json()]);
    }
  });
  return patches;
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe("MoveRulebookForm", () => {
  it("offers every other game, focused for choosing", async () => {
    renderForm();

    expect(await choices()).toEqual(["Choose a game", "Azul", "Catan: Seafarers", "Pandemic"]);
    expect(select()).toHaveFocus();
  });

  it("can't move before the games have loaded", () => {
    server.use(gameHandlers.list.loading);
    renderForm();

    expect(within(select()).getByRole("option")).toHaveTextContent("Loading games…");
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
  });

  it("moves the rulebook, and closes once the list shown has it", async () => {
    const patches = sentPatches();
    const { client, onDone } = renderForm();
    // The two games' lists, cached from their pages but not shown here.
    await client.prefetchQuery(gameRulebooksQuery(1));
    await client.prefetchQuery(gameRulebooksQuery(SEAFARERS));
    let libraryUpdatesWhenDone: number | undefined;
    onDone.mockImplementation(() => {
      libraryUpdatesWhenDone = client.getQueryState(allRulebooksQuery().queryKey)?.dataUpdateCount;
    });
    await choices();

    moveTo(SEAFARERS);

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(patches).toEqual([["/api/rulebooks/1", { game_id: SEAFARERS }]]);
    // The library's list had asked again and answered before the form closed.
    expect(libraryUpdatesWhenDone).toBe(2);
    // The games' lists ask again when they're next shown.
    for (const gameId of [1, SEAFARERS]) {
      expect(client.getQueryState(gameRulebooksQuery(gameId).queryKey)?.isInvalidated).toBe(true);
    }
    // The games aren't a list of rulebooks: they stay as they were.
    expect(client.getQueryState(gamesQuery().queryKey)?.isInvalidated).toBe(false);
  });

  it("can't be sent twice while the first is on its way", async () => {
    server.use(rulebookHandlers.update.loading);
    renderForm();
    await choices();

    moveTo(SEAFARERS);

    expect(await screen.findByRole("button", { name: "Moving…" })).toBeDisabled();
  });

  it("asks for a game before sending anything", async () => {
    const patches = sentPatches();
    const { onDone } = renderForm();
    await choices();

    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a game.");
    expect(select()).toHaveAccessibleDescription("Choose a game.");
    expect(patches).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says why the move was refused, and stays open", async () => {
    server.use(rulebookHandlers.update.ruleViolation);
    const { onDone } = renderForm();
    await choices();

    moveTo(SEAFARERS);

    expect(await screen.findByRole("alert")).toHaveTextContent("game 99 does not exist");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says why the games couldn't load", async () => {
    server.use(gameHandlers.list.unreachable);
    renderForm();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Couldn't load your games\. Can't reach the backend/,
    );
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
  });

  it("can still move when asking for the games again fails", async () => {
    const { client } = renderForm();
    await choices();

    server.use(gameHandlers.list.unreachable);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.queryByText(/Couldn't load your games/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move" })).toBeEnabled();
  });

  it.each([
    ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
    ["Escape", () => fireEvent.keyDown(select(), { key: "Escape" })],
  ])("closes without moving on %s", async (_case, close) => {
    const patches = sentPatches();
    const { onDone } = renderForm();
    await choices();

    close();

    expect(onDone).toHaveBeenCalledOnce();
    expect(patches).toEqual([]);
  });

  it("closes on no other key", async () => {
    const { onDone } = renderForm();
    await choices();

    fireEvent.keyDown(select(), { key: "Enter" });

    expect(onDone).not.toHaveBeenCalled();
  });

  it("sends only the game, so the name stays", async () => {
    let body: unknown;
    server.use(
      // Answers nothing, so the default mock answers after it.
      http.patch(url("/rulebooks/:rulebookId"), async ({ request }) => {
        body = await request.clone().json();
      }),
    );
    renderForm();
    await choices();

    moveTo(SEAFARERS);

    await waitFor(() => expect(body).toEqual({ game_id: SEAFARERS }));
  });
});
