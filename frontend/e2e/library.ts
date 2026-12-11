import { expect, type APIRequestContext } from "@playwright/test";
import type { GameCreate, GameRead, RulebookRead } from "@/api/types";
import { samplePdf } from "@/mocks/pdf";

/** The backend, as the frontend was built to call it. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/**
 * `prefix` with a part no other test or run has, so tests sharing the stack never pick each
 * other's games, and no two PDFs are the same file (the library refuses a second copy of one).
 */
export function unique(prefix: string) {
  return `${prefix} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** A PDF named `title`.pdf, with `pages` pages that each say the title and page number. */
export function pdf(title: string, pages = 2) {
  return {
    name: `${title}.pdf`,
    mimeType: "application/pdf",
    buffer: Buffer.from(samplePdf(title, pages)),
  };
}

/** Add a game named `name`, with any other fields given, through the API, for a test about
 * something else. */
export async function createGame(
  request: APIRequestContext,
  name: string,
  fields: Partial<Omit<GameCreate, "name">> = {},
): Promise<GameRead> {
  const response = await request.post(`${API_URL}/api/games`, { data: { name, ...fields } });
  expect(response.status()).toBe(201);
  return response.json();
}

/** Add `file` to the game's rulebooks through the API; it's then read as an upload is. */
export async function addRulebook(
  request: APIRequestContext,
  gameId: number,
  file: ReturnType<typeof pdf>,
): Promise<RulebookRead> {
  const response = await request.post(`${API_URL}/api/games/${gameId}/rulebooks`, {
    multipart: { file },
  });
  expect(response.status()).toBe(201);
  return response.json();
}

/** Wait until the rulebook has been read and is ready to search. */
export async function waitUntilReady(request: APIRequestContext, rulebookId: number) {
  await expect
    .poll(
      async () => {
        const response = await request.get(`${API_URL}/api/rulebooks`);
        const rulebooks: RulebookRead[] = await response.json();
        return rulebooks.find((rulebook) => rulebook.id === rulebookId)?.status;
      },
      { timeout: 90_000 },
    )
    .toBe("ready");
}
