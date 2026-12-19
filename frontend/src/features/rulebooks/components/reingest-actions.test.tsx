import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RulebookRead } from "@/api/types";
import { allRulebooksQuery } from "@/features/rulebooks/api/queries";
import { ReingestActions } from "@/features/rulebooks/components/reingest-actions";
import { createTestQueryClient } from "@/lib/query-client";
import { INDEX_ERROR, rulebooks } from "@/mocks/fixtures";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

// Azul's rulebook is incomplete, with 4 pages unread; Catan's is ready, with 16 pages, and here
// also failed, as when indexing it failed.
const INCOMPLETE = fixture("azul-rules.pdf");
const READY = fixture("catan-rules.pdf");
const FAILED: RulebookRead = { ...READY, status: "failed", error: INDEX_ERROR };

/** Render the actions for a rulebook, with the library's list cached. */
function renderActions(rulebook: RulebookRead) {
  const client = createTestQueryClient();
  client.setQueryData(allRulebooksQuery().queryKey, rulebooks);
  render(
    <QueryClientProvider client={client}>
      <ReingestActions rulebook={rulebook} />
    </QueryClientProvider>,
  );
  return client;
}

/** The rulebook's status in the cached list. */
function cachedStatus(client: ReturnType<typeof createTestQueryClient>, rulebookId: number) {
  return client
    .getQueryData<RulebookRead[]>(allRulebooksQuery().queryKey)
    ?.find((rulebook) => rulebook.id === rulebookId)?.status;
}

/** The ingest requests sent from now on, each as its path and body. */
function sentIngests() {
  const sent: [string, unknown][] = [];
  server.events.on("request:start", async ({ request }) => {
    if (request.method === "POST") {
      sent.push([new URL(request.url).pathname, await request.clone().json()]);
    }
  });
  return sent;
}

async function openParseAgain() {
  fireEvent.click(screen.getByRole("button", { name: "Parse again" }));
  return screen.findByRole("alertdialog");
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe("ReingestActions", () => {
  it.each([
    ["an incomplete rulebook, counting the pages it reads", INCOMPLETE, "Retry: read 4 pages"],
    ["one with 1 page unread", { ...INCOMPLETE, unread_page_count: 1 }, "Retry: read 1 page"],
    ["a failed rulebook", FAILED, "Retry"],
  ])("offers Retry and Parse again for %s", (_, rulebook, retry) => {
    renderActions(rulebook);

    expect(screen.getByRole("button", { name: retry })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Parse again" })).toBeInTheDocument();
  });

  it("offers only Parse again for a ready rulebook", () => {
    renderActions(READY);

    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Parse again" })).toBeInTheDocument();
  });

  it.each(["catan-almanac.pdf", "azul-summary.pdf"])(
    "offers nothing while %s is being ingested",
    (filename) => {
      renderActions(fixture(filename));

      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    },
  );

  it("retries keeping the pages already read, and shows the rulebook waiting", async () => {
    const sent = sentIngests();
    const client = renderActions(INCOMPLETE);

    fireEvent.click(screen.getByRole("button", { name: "Retry: read 4 pages" }));

    await waitFor(() => expect(cachedStatus(client, INCOMPLETE.id)).toBe("uploaded"));
    expect(sent).toEqual([[`/api/rulebooks/${INCOMPLETE.id}/ingest`, { reparse: false }]]);
  });

  it("can't retry twice while the first is on its way", async () => {
    server.use(rulebookHandlers.ingest.loading);
    renderActions(FAILED);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("button", { name: "Retrying…" })).toBeDisabled();
  });

  it("says why a retry was refused", async () => {
    server.use(rulebookHandlers.ingest.queued);
    renderActions(FAILED);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the rulebook is already queued or being ingested",
    );
  });

  it("asks before parsing again, saying it costs credit, replaces the text and stops search", async () => {
    renderActions(READY);

    const dialog = await openParseAgain();

    expect(
      within(dialog).getByRole("heading", { name: "Parse catan-rules.pdf again?" }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "The model reads all 16 pages again, which uses OpenAI credit. The text it has now, with " +
        "any edits to it, is replaced, and the rulebook can't be searched until every page is " +
        "read.",
    );
  });

  it("names a single page as its page", async () => {
    renderActions({ ...READY, page_count: 1 });

    const dialog = await openParseAgain();

    expect(dialog).toHaveTextContent("The model reads its page again");
  });

  it("parses every page again once confirmed, shows the rulebook waiting and closes", async () => {
    const sent = sentIngests();
    const client = renderActions(READY);
    const dialog = await openParseAgain();

    fireEvent.click(within(dialog).getByRole("button", { name: "Parse again" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(sent).toEqual([[`/api/rulebooks/${READY.id}/ingest`, { reparse: true }]]);
    expect(cachedStatus(client, READY.id)).toBe("uploaded");
  });

  it("sends nothing when Parse again is cancelled", async () => {
    const sent = sentIngests();
    renderActions(READY);
    const dialog = await openParseAgain();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(sent).toEqual([]);
  });

  it("can't parse again twice while the first is on its way", async () => {
    server.use(rulebookHandlers.ingest.loading);
    renderActions(READY);
    const dialog = await openParseAgain();

    fireEvent.click(within(dialog).getByRole("button", { name: "Parse again" }));

    expect(await within(dialog).findByRole("button", { name: "Starting…" })).toBeDisabled();
  });

  it("says why Parse again failed and stays, with no error when opened again", async () => {
    server.use(rulebookHandlers.ingest.unreachable);
    renderActions(READY);
    let dialog = await openParseAgain();

    fireEvent.click(within(dialog).getByRole("button", { name: "Parse again" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Can't reach the backend");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    dialog = await openParseAgain();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });
});
