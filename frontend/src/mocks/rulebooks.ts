import { http, HttpResponse } from "msw";
import type {
  RulebookMarkdown,
  RulebookMarkdownUpdate,
  RulebookRead,
  RulebookUpdate,
} from "@/api/types";
import { games, rulebookMarkdown, rulebooks } from "@/mocks/fixtures";
import { samplePdf } from "@/mocks/pdf";
import {
  invalidBody,
  noContent,
  notFound,
  ruleViolation,
  staysLoading,
  url,
} from "@/mocks/responses";

const gameRulebooks = url("/games/:gameId/rulebooks");
const all = url("/rulebooks");
const one = url("/rulebooks/:rulebookId");
const file = url("/rulebooks/:rulebookId/file");
const markdown = url("/rulebooks/:rulebookId/markdown");
const ingest = url("/rulebooks/:rulebookId/ingest");

function findRulebook(rulebookId: unknown) {
  return rulebooks.find((rulebook) => rulebook.id === Number(rulebookId));
}

function rulebookNotFound(rulebookId: unknown) {
  return notFound(`rulebook ${rulebookId} does not exist`);
}

const QUEUED = "the rulebook is already queued or being ingested";
const NOT_PARSED = "the rulebook has no Markdown to edit until its parse finishes";

function missingPage(pageCount: number) {
  return ruleViolation(
    "the Markdown must keep one line for each page, from <!-- page 1 --> to " +
      `<!-- page ${pageCount} -->, in order`,
  );
}

// The line breaks Python's `str.splitlines()` splits at, as the backend reads the Markdown.
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;

/**
 * Whether each page's `<!-- page N -->` line is there, alone on its line but for trailing
 * whitespace, 1 to the page count in order: the backend's check.
 */
function hasEveryPage(text: string, pageCount: number) {
  const pages = text
    .split(LINE_BREAK)
    .map((line) => /^<!-- page (\d+) -->$/.exec(line.trimEnd()))
    .filter((match) => match !== null)
    .map((match) => Number(match[1]));
  return pages.length === pageCount && pages.every((page, index) => page === index + 1);
}

/**
 * The fixture rulebook queued to be ingested again, as a Markdown save or an ingest answers; one
 * already queued or being ingested is refused, as the backend refuses it.
 */
function queueAgain(rulebookId: unknown, status = 200) {
  const rulebook = findRulebook(rulebookId);
  if (!rulebook) {
    return rulebookNotFound(rulebookId);
  }
  if (rulebook.status === "uploaded" || rulebook.status === "processing") {
    return ruleViolation(QUEUED);
  }
  return HttpResponse.json<RulebookRead>(
    { ...rulebook, status: "uploaded", error: null },
    { status },
  );
}

/** Mock answers for the rulebook endpoints, by endpoint; `ok` answers from the fixtures. */
export const rulebookHandlers = {
  listForGame: {
    ok: http.get(gameRulebooks, ({ params }) => {
      const gameId = Number(params.gameId);
      if (!games.some((game) => game.id === gameId)) {
        return notFound(`game ${params.gameId} does not exist`);
      }
      return HttpResponse.json<RulebookRead[]>(
        rulebooks.filter((rulebook) => rulebook.game_id === gameId),
      );
    }),
    empty: http.get(gameRulebooks, () => HttpResponse.json<RulebookRead[]>([])),
    loading: http.get(gameRulebooks, staysLoading()),
    unreachable: http.get(gameRulebooks, () => HttpResponse.error()),
  },
  add: {
    /** Saves nothing: answers with a new rulebook named after the sent file, waiting to be parsed. */
    ok: http.post(gameRulebooks, async ({ params, request }) => {
      const game = games.find((candidate) => candidate.id === Number(params.gameId));
      if (!game) {
        return notFound(`game ${params.gameId} does not exist`);
      }
      const upload = (await request.formData()).get("file");
      const rulebook: RulebookRead = {
        id: 100,
        game_id: game.id,
        game_name: game.name,
        filename: upload instanceof File ? upload.name : "rulebook.pdf",
        page_count: 4,
        status: "uploaded",
        error: null,
        parse_report: null,
        created_at: "2026-12-07T12:00:00Z",
        updated_at: "2026-12-07T12:00:00Z",
      };
      return HttpResponse.json<RulebookRead>(rulebook, { status: 201 });
    }),
    tooLarge: http.post(gameRulebooks, () =>
      HttpResponse.json({ detail: "the PDF is over 50 MB" }, { status: 413 }),
    ),
    duplicate: http.post(gameRulebooks, () =>
      ruleViolation("this PDF is already in the library, for Catan", {
        duplicate_of: { rulebook_id: 1, game_id: 1, name: "Catan" },
      }),
    ),
    unreadable: http.post(gameRulebooks, () => ruleViolation("the file is not a readable PDF")),
    loading: http.post(gameRulebooks, staysLoading()),
    unreachable: http.post(gameRulebooks, () => HttpResponse.error()),
  },
  listAll: {
    ok: http.get(all, () => HttpResponse.json<RulebookRead[]>(rulebooks)),
    empty: http.get(all, () => HttpResponse.json<RulebookRead[]>([])),
    loading: http.get(all, staysLoading()),
    unreachable: http.get(all, () => HttpResponse.error()),
  },
  file: {
    /** A PDF with the rulebook's page count, so a citation's page exists. */
    ok: http.get(file, ({ params }) => {
      const rulebook = findRulebook(params.rulebookId);
      if (!rulebook) {
        return rulebookNotFound(params.rulebookId);
      }
      return new HttpResponse(samplePdf(rulebook.filename, rulebook.page_count), {
        headers: { "Content-Type": "application/pdf" },
      });
    }),
    notFound: http.get(file, ({ params }) => rulebookNotFound(params.rulebookId)),
  },
  update: {
    /** Saves nothing: answers with the fixture rulebook renamed or moved as sent. */
    ok: http.patch<{ rulebookId: string }, RulebookUpdate>(one, async ({ params, request }) => {
      const rulebook = findRulebook(params.rulebookId);
      if (!rulebook) {
        return rulebookNotFound(params.rulebookId);
      }
      const { game_id, filename } = await request.json();
      const game = games.find((candidate) => candidate.id === (game_id ?? rulebook.game_id));
      if (!game) {
        return ruleViolation(`game ${game_id} does not exist`);
      }
      return HttpResponse.json<RulebookRead>({
        ...rulebook,
        game_id: game.id,
        game_name: game.name,
        filename: filename ?? rulebook.filename,
      });
    }),
    notFound: http.patch(one, ({ params }) => rulebookNotFound(params.rulebookId)),
    ruleViolation: http.patch(one, () => ruleViolation("game 99 does not exist")),
    invalid: http.patch(one, () =>
      invalidBody("filename", "String should have at most 255 characters", "string_too_long"),
    ),
    loading: http.patch(one, staysLoading()),
    unreachable: http.patch(one, () => HttpResponse.error()),
  },
  delete: {
    ok: http.delete(one, noContent),
    notFound: http.delete(one, ({ params }) => rulebookNotFound(params.rulebookId)),
    loading: http.delete(one, staysLoading()),
    unreachable: http.delete(one, () => HttpResponse.error()),
  },
  markdown: {
    /** A ready rulebook's Markdown, and null for one whose pages aren't all parsed yet. */
    ok: http.get(markdown, ({ params }) => {
      const rulebook = findRulebook(params.rulebookId);
      if (!rulebook) {
        return rulebookNotFound(params.rulebookId);
      }
      return HttpResponse.json<RulebookMarkdown>({
        markdown: rulebookMarkdown[rulebook.id] ?? null,
      });
    }),
    notFound: http.get(markdown, ({ params }) => rulebookNotFound(params.rulebookId)),
    loading: http.get(markdown, staysLoading()),
  },
  updateMarkdown: {
    /**
     * Saves nothing: answers with the rulebook queued to be ingested from the sent Markdown, after
     * the backend's checks: a rulebook with Markdown to edit, and a line for each of its pages.
     */
    ok: http.put<{ rulebookId: string }, RulebookMarkdownUpdate>(
      markdown,
      async ({ params, request }) => {
        const rulebook = findRulebook(params.rulebookId);
        if (!rulebook) {
          return rulebookNotFound(params.rulebookId);
        }
        if (rulebookMarkdown[rulebook.id] === undefined) {
          return ruleViolation(NOT_PARSED);
        }
        if (!hasEveryPage((await request.json()).markdown, rulebook.page_count)) {
          return missingPage(rulebook.page_count);
        }
        return queueAgain(rulebook.id);
      },
    ),
    notParsed: http.put(markdown, () => ruleViolation(NOT_PARSED)),
    missingPage: http.put(markdown, ({ params }) =>
      missingPage(findRulebook(params.rulebookId)?.page_count ?? 1),
    ),
    queued: http.put(markdown, () => ruleViolation(QUEUED)),
  },
  ingest: {
    /** Saves nothing: answers with the rulebook queued, as Retry and Parse again both do. */
    ok: http.post(ingest, ({ params }) => queueAgain(params.rulebookId, 202)),
    queued: http.post(ingest, () => ruleViolation(QUEUED)),
    loading: http.post(ingest, staysLoading()),
    unreachable: http.post(ingest, () => HttpResponse.error()),
  },
};
