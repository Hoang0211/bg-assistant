import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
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
  const view = render(
    <QueryClientProvider client={client}>
      <RulebookText rulebook={rulebook} />
    </QueryClientProvider>,
  );
  const rerender = (next: RulebookRead) =>
    view.rerender(
      <QueryClientProvider client={client}>
        <RulebookText rulebook={next} />
      </QueryClientProvider>,
    );
  return { client, rerender };
}

async function field() {
  return screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Rulebook text" });
}

function type(textarea: HTMLTextAreaElement, value: string) {
  fireEvent.change(textarea, { target: { value } });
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
        HttpResponse.json({ markdown: reparsed }),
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
        HttpResponse.json({ markdown: reparsed }),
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
        HttpResponse.json({ markdown: newer }),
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

  describe("a failed parse", () => {
    // Failed on page 3 of 8: pages 1 and 2, then an empty line for each page it never read.
    const FAILED = fixture("azul-rules.pdf");
    const PARTIAL = rulebookMarkdown[FAILED.id];
    const NOTE =
      "Not read yet: pages 3 to 8. Type in what you can from the PDF and save, then use Retry " +
      "to read the empty pages after the last one you typed. Parse again reads every page " +
      "from the start.";

    it("shows the text it has to edit, and says which pages it never read", async () => {
      renderText(FAILED);
      const textarea = await field();

      expect(textarea).toHaveValue(PARTIAL);
      expect(textarea).not.toHaveAttribute("readonly");
      expect(textarea).toHaveAccessibleDescription(expect.stringContaining(NOTE));
    });

    it("saves a page typed in, leaving the pages after it for Retry, and asks which are left", async () => {
      server.use(rulebookHandlers.updateMarkdown.leftToRetry);
      const sent = sentRequests();
      const { client } = renderText(FAILED);
      const textarea = await field();
      const typed = PARTIAL.replace("<!-- page 3 -->", "<!-- page 3 -->\n\nScoring.");

      type(textarea, typed);
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() =>
        expect(
          sent.filter(({ request }) => request === `GET /api/rulebooks/${FAILED.id}/markdown`),
        ).toHaveLength(2),
      );
      expect(sent.filter(({ request }) => request.startsWith("PUT"))).toEqual([
        { request: `PUT /api/rulebooks/${FAILED.id}/markdown`, body: { markdown: typed } },
      ]);
      const listed = client.getQueryData(allRulebooksQuery().queryKey);
      expect(listed?.find((rulebook) => rulebook.id === FAILED.id)?.status).toBe("failed");
    });

    it("names no unread pages once it read every page, even blank ones", async () => {
      // The parse finished, then a later step failed: its blank pages were read, so Retry
      // won't read them again.
      server.use(
        http.get(url("/rulebooks/:rulebookId/markdown"), () =>
          HttpResponse.json({ markdown: PARTIAL, unread_from: null }),
        ),
      );
      renderText(FAILED);

      expect(await field()).toHaveValue(PARTIAL);
      expect(screen.queryByText(/Not read yet/)).not.toBeInTheDocument();
    });

    it("drops the note once Retry queues the rulebook", async () => {
      const { rerender } = renderText(FAILED);
      await field();

      rerender({ ...FAILED, status: "uploaded", error: null });

      expect(screen.queryByText(/Not read yet/)).not.toBeInTheDocument();
    });
  });

  it("says the text comes once every page is parsed", async () => {
    renderText(fixture("azul-summary.pdf"));

    expect(
      await screen.findByText("The text shows here once every page is parsed."),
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
