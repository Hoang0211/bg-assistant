import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError } from "@/api/client";
import type { GameCreate, RulebookRead } from "@/api/types";
import { gameQuery, gamesQuery } from "@/features/games/api/queries";
import { NewGame } from "@/features/games/views/new-game";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";
import { gameHandlers } from "@/mocks/games";
import { url } from "@/mocks/responses";
import { server } from "@/mocks/server";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

// The upload request itself is checked in a story and the e2e upload (jsdom can't send a form);
// here it only answers, so these tests cover what the page does with each answer.
const { sendRulebook } = vi.hoisted(() => ({ sendRulebook: vi.fn() }));
vi.mock("@/features/rulebooks/api/uploads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/rulebooks/api/uploads")>()),
  sendRulebook,
}));

// The id the mock gives a new game.
const NEW_ID = 100;
const SAVED: RulebookRead = { ...rulebooks[0], id: 100, game_id: NEW_ID, status: "uploaded" };

function pdf(name: string, type = "application/pdf") {
  return new File(["%PDF-1.7"], name, { type });
}

function renderPage() {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <NewGame />
    </QueryClientProvider>,
  );
  return client;
}

/** Fill in the name once the form has loaded, and pick these files. */
async function fillIn(name: string, files: File[] = []) {
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: name } });
  if (files.length > 0) {
    fireEvent.change(screen.getByLabelText("Add rulebooks"), { target: { files } });
  }
}

function save() {
  fireEvent.click(screen.getByRole("button", { name: "Add game" }));
}

/** Each upload's row, as read: its file, its result and its buttons. */
async function uploads() {
  const list = await screen.findByRole("list", { name: "Uploads" });
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

beforeEach(() => {
  push.mockReset();
  sendRulebook.mockReset();
  sendRulebook.mockResolvedValue(SAVED);
});

describe("NewGame", () => {
  it("adds the game and goes to its page when no PDFs were picked", async () => {
    let body: GameCreate | undefined;
    server.use(
      // Answers nothing, so the default mock answers after it.
      http.post<never, GameCreate>(url("/games"), async ({ request }) => {
        body = await request.clone().json();
      }),
    );
    const client = renderPage();

    await fillIn("Azul");
    save();

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/games/${NEW_ID}`));
    expect(body).toMatchObject({ name: "Azul", is_expansion: false });
    // The game's page shows it without asking for it again.
    expect(client.getQueryData(gameQuery(NEW_ID).queryKey)?.name).toBe("Azul");
    // The lists ask again, so the game shows in them.
    await waitFor(() =>
      expect(client.getQueryState(gamesQuery().queryKey)?.dataUpdateCount).toBe(2),
    );
    expect(sendRulebook).not.toHaveBeenCalled();
  });

  it("sends each PDF to the new game and shows how each went", async () => {
    sendRulebook.mockImplementation(async (_gameId: number, file: File) => {
      switch (file.name) {
        case "big.pdf":
          throw new ApiError(413, { detail: "the PDF is over 50 MB" });
        case "faq.pdf":
          throw new NetworkError(new TypeError("Failed to fetch"));
        case "again.pdf":
          // Already this game's: an earlier send of it worked, though its answer was lost.
          throw new ApiError(422, {
            detail: "this PDF is already in the library, for Azul",
            duplicate_of: { rulebook_id: 7, game_id: NEW_ID, name: "Azul" },
          });
        default:
          return SAVED;
      }
    });
    renderPage();

    await fillIn("Azul", [
      pdf("rules.pdf"),
      pdf("big.pdf"),
      pdf("faq.pdf"),
      pdf("again.pdf"),
      pdf("notes.txt", "text/plain"),
    ]);
    save();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Azul is in your library" }),
    ).toBeInTheDocument();
    await waitFor(async () => expect(await uploads()).not.toContain("Uploading…"));
    expect(await uploads()).toEqual([
      "rules.pdfAdded",
      "big.pdfthe PDF is over 50 MBRemove",
      expect.stringMatching(/^faq\.pdfCan't reach the backend.*RetryRemove$/),
      "again.pdfAdded",
      "notes.txtNot a PDF.Remove",
    ]);
    expect(sendRulebook.mock.calls.map(([gameId, file]) => [gameId, file.name])).toEqual([
      [NEW_ID, "rules.pdf"],
      [NEW_ID, "big.pdf"],
      [NEW_ID, "faq.pdf"],
      [NEW_ID, "again.pdf"],
    ]);
    expect(screen.getByRole("link", { name: "Go to Azul" })).toHaveAttribute(
      "href",
      `/games/${NEW_ID}`,
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("sends a PDF again on Retry", async () => {
    sendRulebook.mockRejectedValueOnce(new NetworkError(new TypeError("Failed to fetch")));
    renderPage();
    await fillIn("Azul", [pdf("rules.pdf")]);
    save();

    fireEvent.click(await screen.findByRole("button", { name: "Retry rules.pdf" }));

    await waitFor(async () => expect(await uploads()).toEqual(["rules.pdfAdded"]));
    expect(sendRulebook).toHaveBeenCalledTimes(2);
  });

  it("sends every PDF picked, over several picks", async () => {
    renderPage();
    await fillIn("Azul", [pdf("rules.pdf")]);

    fireEvent.change(screen.getByLabelText("Add rulebooks"), {
      target: { files: [pdf("faq.pdf")] },
    });
    save();

    await waitFor(async () => expect(await uploads()).toEqual(["rules.pdfAdded", "faq.pdfAdded"]));
  });

  it("doesn't send a PDF removed before saving", async () => {
    renderPage();
    await fillIn("Azul", [pdf("rules.pdf"), pdf("faq.pdf")]);

    fireEvent.click(screen.getByRole("button", { name: "Remove rules.pdf" }));
    save();

    await waitFor(async () => expect(await uploads()).toEqual(["faq.pdfAdded"]));
    expect(sendRulebook).toHaveBeenCalledOnce();
  });

  it("keeps the form and its PDFs when the game can't be saved, and sends none", async () => {
    server.use(gameHandlers.create.ruleViolation);
    renderPage();
    await fillIn("Azul", [pdf("rules.pdf")]);

    save();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the base game is itself an expansion",
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Azul");
    expect(screen.getByRole("list", { name: "Picked rulebooks" })).toHaveTextContent("rules.pdf");
    expect(sendRulebook).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("shows why the library couldn't load, and tries again", async () => {
    server.use(gameHandlers.list.unreachable);
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load your library");
    server.resetHandlers();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
  });

  it("keeps the form, and what's typed, when asking for the library again fails", async () => {
    const client = renderPage();
    await fillIn("Root");

    server.use(gameHandlers.list.unreachable);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByLabelText("Name")).toHaveValue("Root");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
