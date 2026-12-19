import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INGEST_POLL_MS } from "@/features/rulebooks/utils/status";
import { RulebookDetail } from "@/features/rulebooks/views/rulebook-detail";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";
import { url } from "@/mocks/responses";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

const { push, search } = vi.hoisted(() => ({
  push: vi.fn(),
  search: { value: "" },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(search.value),
}));

// pdf.js can't draw in jsdom: this stand-in shows what the viewer was given, and asks for the
// next page as the real one's Next does. The real viewer is checked in its stories.
vi.mock("@/features/rulebooks/components/pdf-viewer", () => ({
  PdfViewer: ({
    url,
    page,
    onPageChange,
  }: {
    url: string;
    page: number;
    onPageChange: (page: number) => void;
  }) => (
    <div>
      <p>
        Viewer: {url} at page {page}
      </p>
      <button onClick={() => onPageChange(page + 1)}>Next</button>
    </div>
  ),
}));

const CATAN_RULES = 1;
const AZUL_RULES = 4;

function renderPage(rulebookId: number) {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <RulebookDetail rulebookId={rulebookId} />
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

beforeEach(() => {
  push.mockReset();
  search.value = "";
});

afterEach(() => {
  server.events.removeAllListeners();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("RulebookDetail", () => {
  it("shows the rulebook's name, game, page count and status", async () => {
    renderPage(CATAN_RULES);

    expect(
      await screen.findByRole("heading", { level: 1, name: "catan-rules.pdf" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Catan" })).toHaveAttribute("href", "/games/1");
    expect(screen.getByText("16 pages")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
  });

  it("shows an incomplete rulebook's notes and its Retry", async () => {
    renderPage(AZUL_RULES);

    expect(await screen.findByText("Incomplete")).toBeInTheDocument();
    expect(screen.getByText("Connection error.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry: read 4 pages" })).toBeInTheDocument();
  });

  it("opens the rulebook's file at the first page", async () => {
    renderPage(CATAN_RULES);

    expect(
      await screen.findByText("Viewer: http://localhost:8000/api/rulebooks/1/file at page 1"),
    ).toBeInTheDocument();
  });

  it("shows the PDF or the text in tabs, keeping an edit when switching", async () => {
    renderPage(CATAN_RULES);
    await screen.findByText(/^Viewer: /);

    fireEvent.click(screen.getByRole("tab", { name: "Text" }));
    const textarea = await screen.findByRole("textbox", { name: "Rulebook text" });
    fireEvent.change(textarea, { target: { value: "An edit." } });
    expect(screen.queryByText(/^Viewer: /)).not.toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "PDF" }));
    expect(screen.getByText(/^Viewer: /)).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Text" }));

    expect(screen.getByRole("textbox", { name: "Rulebook text" })).toHaveValue("An edit.");
  });

  it("opens the PDF tab at an unread page picked in the text", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    renderPage(AZUL_RULES);
    fireEvent.click(await screen.findByRole("tab", { name: "Text" }));

    fireEvent.click(await screen.findByRole("button", { name: "Page 3" }));

    expect(replaceState).toHaveBeenCalledWith(null, "", "?page=3");
    expect(screen.getByRole("tab", { name: "PDF" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(/^Viewer: /)).toBeVisible();
  });

  it("opens the file at the URL's page", async () => {
    search.value = "page=8";
    renderPage(CATAN_RULES);

    expect(await screen.findByText(/at page 8$/)).toBeInTheDocument();
  });

  it.each(["0", "abc", "2.5"])("opens the first page for ?page=%s", async (page) => {
    search.value = `page=${page}`;
    renderPage(CATAN_RULES);

    expect(await screen.findByText(/at page 1$/)).toBeInTheDocument();
  });

  it("keeps the page turned to in the URL, replacing it so Back leaves the rulebook", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    renderPage(CATAN_RULES);

    fireEvent.click(await screen.findByRole("button", { name: "Next" }));

    expect(replaceState).toHaveBeenCalledWith(null, "", "?page=2");
  });

  it("opens the rename form under the name, in place of the actions", async () => {
    renderPage(CATAN_RULES);

    fireEvent.click(await screen.findByRole("button", { name: "Rename catan-rules.pdf" }));

    expect(screen.getByRole("textbox", { name: "Rulebook name" })).toHaveValue("catan-rules.pdf");
    expect(screen.getByRole("heading", { level: 1, name: "catan-rules.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument();
  });

  it("can move the rulebook to another game", async () => {
    renderPage(CATAN_RULES);

    fireEvent.click(await screen.findByRole("button", { name: "Move catan-rules.pdf" }));

    expect(screen.getByRole("combobox", { name: "Move catan-rules.pdf to" })).toBeInTheDocument();
  });

  it("goes to the rulebooks list once deleted, without saying it isn't in the library", async () => {
    renderPage(CATAN_RULES);

    fireEvent.click(await screen.findByRole("button", { name: "Delete catan-rules.pdf" }));
    const dialog = await screen.findByRole("alertdialog");
    // The list asked for again after the delete, as the backend answers it then.
    server.use(
      http.get(url("/rulebooks"), () =>
        HttpResponse.json(rulebooks.filter((rulebook) => rulebook.id !== CATAN_RULES)),
      ),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/rulebooks"));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("This rulebook isn't in your library")).not.toBeInTheDocument();
  });

  it("says the rulebook isn't in the library", async () => {
    renderPage(99);

    expect(await screen.findByText("This rulebook isn't in your library")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to rulebooks" })).toHaveAttribute(
      "href",
      "/rulebooks",
    );
  });

  it("shows it's loading", () => {
    server.use(rulebookHandlers.listAll.loading);
    renderPage(CATAN_RULES);

    expect(screen.getByRole("status", { name: "Loading the rulebook" })).toBeInTheDocument();
  });

  it("shows why the rulebook couldn't load, and tries again", async () => {
    server.use(rulebookHandlers.listAll.unreachable);
    renderPage(CATAN_RULES);

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this rulebook");
    server.resetHandlers();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "catan-rules.pdf" }),
    ).toBeInTheDocument();
  });

  it("keeps showing the rulebook when asking for the list again fails", async () => {
    const client = renderPage(CATAN_RULES);
    await screen.findByRole("heading", { level: 1, name: "catan-rules.pdf" });

    server.use(rulebookHandlers.listAll.unreachable);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByRole("heading", { level: 1, name: "catan-rules.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks again every few seconds while a rulebook is being ingested", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requests = countListRequests();
    // Catan's rulebook is ready, but the library has others waiting and being parsed.
    renderPage(CATAN_RULES);
    await screen.findByRole("heading", { level: 1, name: "catan-rules.pdf" });
    expect(requests.value).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(INGEST_POLL_MS));

    expect(requests.value).toBe(2);
  });
});
