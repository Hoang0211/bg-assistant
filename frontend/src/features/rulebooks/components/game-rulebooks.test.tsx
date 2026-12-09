import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RulebookRead } from "@/api/types";
import { GameRulebooks } from "@/features/rulebooks/components/game-rulebooks";
import { INGEST_POLL_MS } from "@/features/rulebooks/utils/status";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";
import { url } from "@/mocks/responses";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

const CATAN = 1;
const SEAFARERS = 2;
const AZUL = 3;

function renderSection(gameId: number) {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <GameRulebooks gameId={gameId} />
    </QueryClientProvider>,
  );
  return client;
}

/** How many times the game's rulebooks are asked for from now on. */
function countListRequests() {
  const count = { value: 0 };
  server.events.on("request:start", ({ request }) => {
    if (
      request.method === "GET" &&
      /\/games\/\d+\/rulebooks$/.test(new URL(request.url).pathname)
    ) {
      count.value += 1;
    }
  });
  return count;
}

afterEach(() => {
  server.events.removeAllListeners();
  vi.useRealTimers();
});

describe("GameRulebooks", () => {
  it("lists the game's rulebooks, each with its status", async () => {
    renderSection(CATAN);

    const section = screen.getByRole("region", { name: "Rulebooks" });
    const items = await within(section).findAllByRole("listitem");

    expect(items.map((item) => within(item).getAllByRole("link")[0].textContent)).toEqual([
      "catan-almanac.pdf",
      "catan-rules.pdf",
    ]);
    expect(items[0]).toHaveTextContent("Parsing");
    expect(items[1]).toHaveTextContent("Ready");
  });

  it("says there are none yet for a game without rulebooks", async () => {
    renderSection(4);

    expect(
      await screen.findByText(
        "No rulebooks yet. Add this game's PDFs to ask questions about its rules.",
      ),
    ).toBeInTheDocument();
  });

  it("shows a placeholder while the rulebooks load", () => {
    server.use(rulebookHandlers.listForGame.loading);
    renderSection(CATAN);

    expect(screen.getByRole("status", { name: "Loading the rulebooks" })).toBeInTheDocument();
  });

  it("says why the rulebooks couldn't load, and loads them again when asked", async () => {
    server.use(rulebookHandlers.listForGame.unreachable);
    renderSection(CATAN);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the rulebooks");
    server.use(rulebookHandlers.listForGame.ok);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("link", { name: "catan-rules.pdf" })).toBeInTheDocument();
  });

  it("keeps showing the rulebooks when asking for them again fails", async () => {
    const client = renderSection(CATAN);
    await screen.findByRole("link", { name: "catan-rules.pdf" });

    server.use(rulebookHandlers.listForGame.unreachable);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByRole("link", { name: "catan-rules.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks again every few seconds while a rulebook is waiting or being parsed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requests = countListRequests();
    renderSection(AZUL);
    await screen.findByRole("link", { name: "azul-summary.pdf" });
    expect(requests.value).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(INGEST_POLL_MS));
    expect(requests.value).toBe(2);
    await act(() => vi.advanceTimersByTimeAsync(INGEST_POLL_MS));
    expect(requests.value).toBe(3);
  });

  it("stops asking once every rulebook is ready or failed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const parsing = rulebooks.find((rulebook) => rulebook.filename === "catan-almanac.pdf")!;
    const answers: RulebookRead[][] = [[parsing], [{ ...parsing, status: "ready" }]];
    server.use(
      http.get(url("/games/:gameId/rulebooks"), () =>
        HttpResponse.json<RulebookRead[]>(answers.shift() ?? []),
      ),
    );
    const requests = countListRequests();
    renderSection(CATAN);
    await screen.findByText("Parsing");

    await act(() => vi.advanceTimersByTimeAsync(INGEST_POLL_MS));
    expect(await screen.findByText("Ready")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(INGEST_POLL_MS * 3));

    expect(requests.value).toBe(2);
  });

  it("doesn't ask again while every rulebook is ready", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requests = countListRequests();
    renderSection(SEAFARERS);
    await screen.findByText("Ready");

    await act(() => vi.advanceTimersByTimeAsync(INGEST_POLL_MS * 3));

    expect(requests.value).toBe(1);
  });

  it("lists a picked file that can't be a rulebook with the reason, and removes it when asked", async () => {
    renderSection(CATAN);
    await screen.findByRole("link", { name: "catan-rules.pdf" });

    fireEvent.change(screen.getByLabelText("Add rulebooks"), {
      target: { files: [new File(["notes"], "notes.txt", { type: "text/plain" })] },
    });

    const uploads = screen.getByRole("list", { name: "Uploads" });
    expect(uploads).toHaveTextContent("notes.txtNot a PDF.");
    fireEvent.click(within(uploads).getByRole("button", { name: "Remove notes.txt" }));
    expect(screen.queryByRole("list", { name: "Uploads" })).not.toBeInTheDocument();
  });
});
