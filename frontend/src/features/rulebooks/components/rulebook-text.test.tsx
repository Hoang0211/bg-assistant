import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RulebookRead } from "@/api/types";
import { allRulebooksQuery, rulebookMarkdownQuery } from "@/features/rulebooks/api/queries";
import { RulebookText } from "@/features/rulebooks/components/rulebook-text";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebookMarkdown, rulebooks } from "@/mocks/fixtures";
import { url } from "@/mocks/responses";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

function fixture(filename: string): RulebookRead {
  return rulebooks.find((rulebook) => rulebook.filename === filename)!;
}

// Ready, 16 pages, with its text.
const CATAN_RULES = fixture("catan-rules.pdf");
const STORED = rulebookMarkdown[CATAN_RULES.id];

function renderText(rulebook: RulebookRead = CATAN_RULES) {
  const client = createTestQueryClient();
  client.setQueryData(allRulebooksQuery().queryKey, rulebooks);
  const onOpenPage = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <RulebookText rulebook={rulebook} onOpenPage={onOpenPage} />
    </QueryClientProvider>,
  );
  const rerender = (next: RulebookRead) =>
    view.rerender(
      <QueryClientProvider client={client}>
        <RulebookText rulebook={next} onOpenPage={onOpenPage} />
      </QueryClientProvider>,
    );
  return { client, rerender, onOpenPage };
}

async function field() {
  return screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Rulebook text" });
}

function type(textarea: HTMLTextAreaElement, value: string) {
  fireEvent.change(textarea, { target: { value } });
}

/** The PUTs among the requests sent. */
function puts(sent: { request: string; body?: unknown }[]) {
  return sent.filter(({ request }) => request.startsWith("PUT"));
}

/** The requests sent from now on, as "METHOD path", with each PUT's body. */
function sentRequests() {
  const sent: { request: string; body?: unknown }[] = [];
  server.events.on("request:start", async ({ request }) => {
    const entry = `${request.method} ${new URL(request.url).pathname}`;
    sent.push({
      request: entry,
      body: request.method === "PUT" ? await request.clone().json() : undefined,
    });
  });
  return sent;
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe("RulebookText", () => {
  it("shows the rulebook's text to edit, with Save and Discard off until it's changed", async () => {
    renderText();

    expect(await field()).toHaveValue(STORED);
    expect(screen.getByText(/keep each one as it is, alone on its line/)).toBeInTheDocument();
    expect(
      screen.getByText(/under a page's line marks the page read and blank/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/A page with nothing under its line isn't read yet/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeDisabled();
  });

  it("discards changes, back to the stored text", async () => {
    renderText();
    const textarea = await field();

    type(textarea, `${STORED}\nA fix.`);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));

    await waitFor(() => expect(textarea).toHaveValue(STORED));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("saves the edit, queuing the rulebook in the lists, and starts again from the saved text", async () => {
    const sent = sentRequests();
    const { client } = renderText();
    const edited = STORED.replace(
      "95 resource cards",
      "95 resource cards and 25 development cards",
    );
    const textarea = await field();

    type(textarea, edited);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
    expect(sent.filter(({ request }) => request.startsWith("PUT"))).toEqual([
      { request: "PUT /api/rulebooks/1/markdown", body: { markdown: edited } },
    ]);
    expect(textarea).toHaveValue(edited);
    expect(client.getQueryData(rulebookMarkdownQuery(1).queryKey)).toMatchObject({
      markdown: edited,
    });
    const listed = client.getQueryData(allRulebooksQuery().queryKey);
    expect(listed?.find((rulebook) => rulebook.id === 1)?.status).toBe("uploaded");
  });

  it.each([
    [
      "a page's line deleted",
      (text: string) => text.replace("<!-- page 2 -->\n", ""),
      "The <!-- page 2 --> line is missing, out of order or not alone on its line.",
    ],
    [
      "text typed on a page's line",
      (text: string) => text.replace("<!-- page 5 -->", "<!-- page 5 --> Setup"),
      "The <!-- page 5 --> line is missing, out of order or not alone on its line.",
    ],
    [
      "the last page's line deleted",
      (text: string) => text.replace("<!-- page 16 -->\n", ""),
      "The <!-- page 16 --> line is missing, out of order or not alone on its line.",
    ],
    [
      "a line past the last page",
      (text: string) => `${text}\n<!-- page 17 -->\n`,
      "There's a page line after <!-- page 16 -->, the last page's.",
    ],
  ])("doesn't send an edit with %s, and says which line", async (_, edit, message) => {
    const sent = sentRequests();
    renderText();
    const textarea = await field();

    type(textarea, edit(STORED));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent("Keep each page's line as it was: chats cite pages from them.");
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(sent.filter(({ request }) => request.startsWith("PUT"))).toEqual([]);
  });

  it("can't be saved twice, or edited, while the first save is on its way", async () => {
    server.use(rulebookHandlers.updateMarkdown.loading);
    renderText();
    const textarea = await field();

    type(textarea, `${STORED}\nA fix.`);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("button", { name: "Saving…" })).toBeDisabled();
    // Once saved, the field takes the saved text, which would drop anything typed meanwhile.
    expect(textarea).toHaveAttribute("readonly");
  });

  it("says why the backend refused the save, and keeps the edit", async () => {
    server.use(rulebookHandlers.updateMarkdown.queued);
    renderText();
    const textarea = await field();

    type(textarea, `${STORED}\nA fix.`);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the rulebook is already queued or being ingested",
    );
    expect(textarea).toHaveValue(`${STORED}\nA fix.`);
  });

  it("can't be edited while the rulebook is being ingested", async () => {
    renderText({ ...CATAN_RULES, status: "processing" });

    expect(await field()).toHaveAttribute("readonly");
    expect(screen.getByText("Editing is off until the rulebook is ingested.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("can't save an edit made before the rulebook went to be ingested, but can discard it", async () => {
    const { rerender } = renderText();
    type(await field(), `${STORED}\nA fix.`);

    rerender({ ...CATAN_RULES, status: "uploaded" });

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeEnabled();
  });

  it("asks for the text again once an ingest finishes, as a parse writes it anew", async () => {
    const sent = sentRequests();
    const { rerender } = renderText({ ...CATAN_RULES, status: "processing" });
    await field();
    const reparsed = STORED.replace("95 resource cards", "95 resource cards, read again");
    server.use(
      http.get(url("/rulebooks/:rulebookId/markdown"), () =>
        HttpResponse.json({ markdown: reparsed, unread_pages: [] }),
      ),
    );

    rerender(CATAN_RULES);

    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue(reparsed));
    expect(sent.filter(({ request }) => request === "GET /api/rulebooks/1/markdown")).toHaveLength(
      2,
    );
  });

  it("shows a later parse's text over an edit it saved before", async () => {
    const { rerender } = renderText();
    const textarea = await field();
    type(textarea, `${STORED}\nA fix.`);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
    rerender({ ...CATAN_RULES, status: "uploaded" });
    const reparsed = STORED.replace("95 resource cards", "95 resource cards, read again");
    server.use(
      http.get(url("/rulebooks/:rulebookId/markdown"), () =>
        HttpResponse.json({ markdown: reparsed, unread_pages: [] }),
      ),
    );

    // Parse again, once the saved edit was ingested.
    rerender(CATAN_RULES);

    await waitFor(() => expect(textarea).toHaveValue(reparsed));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps what's been typed when the text is fetched again, and discards back to the new text", async () => {
    const { client } = renderText();
    const textarea = await field();
    const newer = `${STORED}\nSaved from another tab.`;
    server.use(
      http.get(url("/rulebooks/:rulebookId/markdown"), () =>
        HttpResponse.json({ markdown: newer, unread_pages: [] }),
      ),
    );

    type(textarea, `${STORED}\nTyped here.`);
    // TanStack Query tells the page in a timeout of 0 after the fetch, so the form has the new
    // text only once that has run.
    await act(async () => {
      await client.refetchQueries({ queryKey: rulebookMarkdownQuery(1).queryKey });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(textarea).toHaveValue(`${STORED}\nTyped here.`);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(textarea).toHaveValue(newer));
  });

  describe("a whole text", () => {
    // Catan's page 2 with its text deleted, so nothing is under its line.
    const PAGE_2_EMPTIED = STORED.replace("\n## Section 2\n\nThe rules on page 2.\n", "");

    it.each(["ready", "failed"] as const)(
      "asks before a save leaves a page of a %s rulebook empty, and saves once confirmed",
      async (status) => {
        const sent = sentRequests();
        renderText({ ...CATAN_RULES, status });
        type(await field(), PAGE_2_EMPTIED);

        fireEvent.click(screen.getByRole("button", { name: "Save" }));

        const dialog = await screen.findByRole("alertdialog");
        expect(within(dialog).getByRole("heading", { name: "Leave page 2 empty?" })).toBeVisible();
        expect(dialog).toHaveTextContent(
          "A page with nothing under its line counts as unread, so the rulebook can't be " +
            "searched until it's typed in or Retry has the model read it, which uses OpenAI " +
            "credit. For a blank page, put <!-- blank --> under its line instead.",
        );
        expect(puts(sent)).toEqual([]);
        fireEvent.click(within(dialog).getByRole("button", { name: "Save anyway" }));

        expect(await screen.findByRole("status")).toHaveTextContent(
          "Saved. Page 2 is still to read: use Retry, or type it in.",
        );
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
        expect(puts(sent)).toEqual([
          { request: "PUT /api/rulebooks/1/markdown", body: { markdown: PAGE_2_EMPTIED } },
        ]);
      },
    );

    it("names every page a save would leave empty", async () => {
      renderText();
      type(await field(), PAGE_2_EMPTIED.replace("\n## Section 5\n\nThe rules on page 5.\n", ""));

      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(
        await screen.findByRole("heading", { name: "Leave pages 2 and 5 empty?" }),
      ).toBeVisible();
    });

    it("sends nothing when leaving a page empty is cancelled, and keeps the edit", async () => {
      const sent = sentRequests();
      renderText();
      const textarea = await field();
      type(textarea, PAGE_2_EMPTIED);
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      fireEvent.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
      );

      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(puts(sent)).toEqual([]);
      expect(textarea).toHaveValue(PAGE_2_EMPTIED);
    });

    it("saves a page marked blank without asking", async () => {
      const sent = sentRequests();
      const { client } = renderText();
      const marked = STORED.replace("## Section 2\n\nThe rules on page 2.", "<!-- blank -->");
      type(await field(), marked);

      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(puts(sent)).toHaveLength(1));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      const listed = client.getQueryData(allRulebooksQuery().queryKey);
      expect(listed?.find((rulebook) => rulebook.id === 1)?.status).toBe("uploaded");
    });
  });

  describe("an incomplete rulebook", () => {
    // Page 3 and pages 6 to 8 unread: page 3's reply was cut off, then the model couldn't be
    // reached, so pages 6 to 8 were never tried.
    const INCOMPLETE = fixture("azul-rules.pdf");
    const PARTIAL = rulebookMarkdown[INCOMPLETE.id];
    const NOTE =
      "Not read yet, so the rulebook can't be searched: type these pages in from the PDF, mark " +
      "a blank one with <!-- blank -->, or leave them for Retry.";

    /** The text with `pages` typed in. */
    function typedIn(...pages: number[]) {
      return pages.reduce(
        (text, page) => text.replace(`<!-- page ${page} -->`, `<!-- page ${page} -->\n\nTyped.`),
        PARTIAL,
      );
    }

    it("shows the text to edit, and lists its unread pages with why each failed", async () => {
      renderText(INCOMPLETE);
      const textarea = await field();

      expect(textarea).toHaveValue(PARTIAL);
      expect(textarea).not.toHaveAttribute("readonly");
      expect(textarea).toHaveAccessibleDescription(expect.stringContaining(NOTE));
      const items = within(screen.getByRole("list", { name: "Unread pages" })).getAllByRole(
        "listitem",
      );
      expect(items.map((item) => item.textContent)).toEqual([
        "Page 3 (the last read failed: the reply was cut off at 4000 output tokens)",
        "Page 6",
        "Page 7",
        "Page 8",
      ]);
    });

    it("opens the PDF at an unread page, without sending the form", async () => {
      const { onOpenPage } = renderText(INCOMPLETE);
      const page = await screen.findByRole("button", { name: "Page 6" });

      fireEvent.click(page);

      expect(onOpenPage).toHaveBeenCalledWith(6);
      // In a form, a button of any other type sends it.
      expect(page).toHaveAttribute("type", "button");
    });

    it.each([
      [[3], "Saved. Pages 6 to 8 are still to read: use Retry, or type them in."],
      [[3, 6, 7], "Saved. Page 8 is still to read: use Retry, or type it in."],
    ])(
      "saves pages %j typed in without asking, asks for the unread pages again and says which are left",
      async (pages, message) => {
        const sent = sentRequests();
        const { client } = renderText(INCOMPLETE);
        const typed = typedIn(...pages);
        type(await field(), typed);

        fireEvent.click(screen.getByRole("button", { name: "Save" }));

        expect(await screen.findByRole("status")).toHaveTextContent(message);
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
        expect(puts(sent)).toEqual([
          { request: `PUT /api/rulebooks/${INCOMPLETE.id}/markdown`, body: { markdown: typed } },
        ]);
        await waitFor(() =>
          expect(
            sent.filter(
              ({ request }) => request === `GET /api/rulebooks/${INCOMPLETE.id}/markdown`,
            ),
          ).toHaveLength(2),
        );
        const listed = client.getQueryData(allRulebooksQuery().queryKey);
        expect(listed?.find((rulebook) => rulebook.id === INCOMPLETE.id)?.status).toBe(
          "incomplete",
        );
      },
    );

    it("queues it once every page is typed in, with nothing left to read", async () => {
      const { client } = renderText(INCOMPLETE);
      type(await field(), typedIn(3, 6, 7, 8));

      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() =>
        expect(
          client
            .getQueryData(allRulebooksQuery().queryKey)
            ?.find((rulebook) => rulebook.id === INCOMPLETE.id)?.status,
        ).toBe("uploaded"),
      );
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("drops the saved note once the text is edited again", async () => {
      renderText(INCOMPLETE);
      const textarea = await field();
      type(textarea, typedIn(3));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await screen.findByRole("status");

      type(textarea, `${typedIn(3)}\nMore.`);

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("drops the unread pages and the saved note once Retry queues it", async () => {
      const { rerender } = renderText(INCOMPLETE);
      type(await field(), typedIn(3));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await screen.findByRole("status");

      rerender({ ...INCOMPLETE, status: "uploaded", error: null });

      await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
      expect(screen.queryByText(/Not read yet/)).not.toBeInTheDocument();
    });

    it.each(["processing", "ready", "failed"] as const)(
      "lists no unread pages for a rulebook %s",
      async (status) => {
        // As while Parse again reads every page; never once a parse finishes, but for incomplete.
        renderText({ ...INCOMPLETE, status });

        expect(await field()).toHaveValue(PARTIAL);
        expect(screen.queryByText(/Not read yet/)).not.toBeInTheDocument();
      },
    );
  });

  it("says the text comes once the rulebook is parsed", async () => {
    renderText(fixture("azul-summary.pdf"));

    expect(
      await screen.findByText("The text shows here once the rulebook is parsed."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows it's loading", () => {
    server.use(rulebookHandlers.markdown.loading);
    renderText();

    expect(screen.getByRole("status", { name: "Loading the text" })).toBeInTheDocument();
  });

  it("shows why the text couldn't load, and tries again", async () => {
    server.use(rulebookHandlers.markdown.unreachable);
    renderText();

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the text");
    server.resetHandlers();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await field()).toHaveValue(STORED);
  });

  it("keeps the edit when asking for the text again fails", async () => {
    const { client } = renderText();
    const textarea = await field();
    type(textarea, `${STORED}\nA fix.`);

    server.use(rulebookHandlers.markdown.unreachable);
    await act(async () => {
      await client.refetchQueries();
      // TanStack Query tells the page in a timeout of 0 after the fetch.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(textarea).toHaveValue(`${STORED}\nA fix.`);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
