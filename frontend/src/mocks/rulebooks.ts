import { http, HttpResponse } from "msw";
import type {
  RulebookIngest,
  RulebookMarkdown,
  RulebookMarkdownUpdate,
  RulebookRead,
  RulebookUpdate,
} from "@/api/types";
import { firstWrongPage, unreadPages } from "@/features/rulebooks/utils/markdown";
import { isIngesting } from "@/features/rulebooks/utils/status";
import { games, rulebookMarkdown, rulebookPageErrors, rulebooks } from "@/mocks/fixtures";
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

function missingPage(pageCount: number) {
  return ruleViolation(
    "the Markdown must keep one line for each page, from <!-- page 1 --> to " +
      `<!-- page ${pageCount} -->, in order`,
  );
}

/**
 * The fixture rulebook with `change` made to it, as a Markdown save or an ingest answers; one
 * already queued or being ingested is refused, as the backend refuses it.
 */
function changeUnlessIngesting(
  rulebook: RulebookRead,
  change: Partial<RulebookRead>,
  status = 200,
) {
  if (isIngesting(rulebook)) {
    return ruleViolation(QUEUED);
  }
  return HttpResponse.json<RulebookRead>({ ...rulebook, ...change }, { status });
}

/** Queued to be ingested, as the backend marks a rulebook. */
const QUEUED_AGAIN = { status: "uploaded", error: null } as const;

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
        unread_page_count: 0,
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
    /**
     * The fixture Markdown, null for a rulebook waiting to be parsed, and its unread pages, each
     * with why the model's last try at it failed, if it was tried.
     */
    ok: http.get(markdown, ({ params }) => {
      const rulebook = findRulebook(params.rulebookId);
      if (!rulebook) {
        return rulebookNotFound(params.rulebookId);
      }
      const text = rulebookMarkdown[rulebook.id] ?? null;
      const reasons = rulebookPageErrors[rulebook.id] ?? {};
      return HttpResponse.json<RulebookMarkdown>({
        markdown: text,
        unread_pages: (text === null ? [] : unreadPages(text)).map((page) => ({
          page,
          reason: reasons[page] ?? null,
        })),
      });
    }),
    notFound: http.get(markdown, ({ params }) => rulebookNotFound(params.rulebookId)),
    loading: http.get(markdown, staysLoading()),
    unreachable: http.get(markdown, () => HttpResponse.error()),
  },
  updateMarkdown: {
    /**
     * Saves nothing: answers as the backend does, after its checks (a line for each of its pages,
     * and a rulebook not already queued): queued to be ingested from the sent Markdown, or
     * incomplete and not queued if it leaves a page unread.
     */
    ok: http.put<{ rulebookId: string }, RulebookMarkdownUpdate>(
      markdown,
      async ({ params, request }) => {
        const rulebook = findRulebook(params.rulebookId);
        if (!rulebook) {
          return rulebookNotFound(params.rulebookId);
        }
        const { markdown: text } = await request.json();
        if (firstWrongPage(text, rulebook.page_count) !== null) {
          return missingPage(rulebook.page_count);
        }
        const unread = unreadPages(text).length;
        return changeUnlessIngesting(
          rulebook,
          unread === 0
            ? { ...QUEUED_AGAIN, unread_page_count: 0 }
            : { status: "incomplete", unread_page_count: unread },
        );
      },
    ),
    missingPage: http.put(markdown, ({ params }) =>
      missingPage(findRulebook(params.rulebookId)?.page_count ?? 1),
    ),
    queued: http.put(markdown, () => ruleViolation(QUEUED)),
    loading: http.put(markdown, staysLoading()),
    unreachable: http.put(markdown, () => HttpResponse.error()),
  },
  ingest: {
    /**
     * Saves nothing: answers with the rulebook queued, as Retry and Parse again both do; Parse
     * again empties every page for the model to read.
     */
    ok: http.post<{ rulebookId: string }, RulebookIngest>(ingest, async ({ params, request }) => {
      const rulebook = findRulebook(params.rulebookId);
      if (!rulebook) {
        return rulebookNotFound(params.rulebookId);
      }
      const { reparse } = await request.json();
      const unread = reparse ? { unread_page_count: rulebook.page_count } : {};
      return changeUnlessIngesting(rulebook, { ...QUEUED_AGAIN, ...unread }, 202);
    }),
    queued: http.post(ingest, () => ruleViolation(QUEUED)),
    loading: http.post(ingest, staysLoading()),
    unreachable: http.post(ingest, () => HttpResponse.error()),
  },
};
