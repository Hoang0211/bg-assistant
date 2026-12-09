import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RulebookRead } from "@/api/types";
import { gameRulebooksQuery } from "@/features/rulebooks/api/queries";
import { DeleteRulebookDialog } from "@/features/rulebooks/components/delete-rulebook-dialog";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

const CATAN_RULES = rulebooks.find((rulebook) => rulebook.filename === "catan-rules.pdf")!;

function renderDialog(onDeleted?: () => void) {
  const client = createTestQueryClient();
  client.setQueryData(
    gameRulebooksQuery(1).queryKey,
    rulebooks.filter((rulebook) => rulebook.game_id === 1),
  );
  render(
    <QueryClientProvider client={client}>
      <DeleteRulebookDialog rulebook={CATAN_RULES} onDeleted={onDeleted} />
    </QueryClientProvider>,
  );
  return client;
}

async function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Delete catan-rules.pdf" }));
  return screen.findByRole("alertdialog");
}

function cachedNames(client: ReturnType<typeof createTestQueryClient>) {
  return client
    .getQueryData<RulebookRead[]>(gameRulebooksQuery(1).queryKey)
    ?.map((rulebook) => rulebook.filename);
}

/** The DELETE requests sent from now on, by path. */
function sentDeletes() {
  const paths: string[] = [];
  server.events.on("request:start", ({ request }) => {
    if (request.method === "DELETE") {
      paths.push(new URL(request.url).pathname);
    }
  });
  return paths;
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe("DeleteRulebookDialog", () => {
  it("asks about the rulebook by name, and says what goes with it", async () => {
    renderDialog();

    const dialog = await openDialog();

    expect(
      within(dialog).getByRole("heading", { name: "Delete catan-rules.pdf?" }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "Its file and its text go with it, so chats can't cite it any more. This can't be undone.",
    );
  });

  it("deletes the rulebook, drops it from the cached lists and closes", async () => {
    const paths = sentDeletes();
    const client = renderDialog();
    const dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(paths).toEqual(["/api/rulebooks/1"]);
    expect(cachedNames(client)).toEqual(["catan-almanac.pdf"]);
  });

  it("says it's deleted while the cached lists still have it", async () => {
    let namesWhenTold: string[] | undefined;
    const onDeleted = vi.fn(() => {
      namesWhenTold = cachedNames(client);
    });
    const client = renderDialog(onDeleted);
    const dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
    expect(namesWhenTold).toEqual(["catan-almanac.pdf", "catan-rules.pdf"]);
  });

  it("can't be sent twice while the first is on its way", async () => {
    server.use(rulebookHandlers.delete.loading);
    renderDialog();
    const dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("button", { name: "Deleting…" })).toBeDisabled();
  });

  it("sends nothing when cancelled", async () => {
    const paths = sentDeletes();
    const client = renderDialog();
    const dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(paths).toEqual([]);
    expect(cachedNames(client)).toEqual(["catan-almanac.pdf", "catan-rules.pdf"]);
  });

  it("says why the delete failed and stays, with no error when opened again", async () => {
    server.use(rulebookHandlers.delete.unreachable);
    const client = renderDialog();
    let dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Can't reach the backend");
    expect(cachedNames(client)).toEqual(["catan-almanac.pdf", "catan-rules.pdf"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    dialog = await openDialog();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });
});
