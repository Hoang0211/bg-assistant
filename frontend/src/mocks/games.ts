import { http, HttpResponse } from "msw";
import type { GameCreate, GameRead, GameUpdate } from "@/api/types";
import { games } from "@/mocks/fixtures";
import {
  invalidBody,
  noContent,
  notFound,
  ruleViolation,
  staysLoading,
  url,
} from "@/mocks/responses";

const list = url("/games");
const one = url("/games/:gameId");

function gameNotFound(gameId: unknown) {
  return notFound(`game ${gameId} does not exist`);
}

// A new game before the sent fields: the backend answers with every field, null for any not sent.
const NEW_GAME: Omit<GameRead, "name"> = {
  id: 100,
  description: null,
  is_expansion: false,
  base_game_id: null,
  min_players: null,
  max_players: null,
  min_age: null,
  min_play_time_minutes: null,
  max_play_time_minutes: null,
  year: null,
  genres: [],
  publisher: null,
  created_at: "2026-12-07T12:00:00Z",
  updated_at: "2026-12-07T12:00:00Z",
};

/** Mock answers for `/api/games`, by endpoint; `ok` answers from the fixtures. */
export const gameHandlers = {
  list: {
    /** The fixture games, or those whose name contains `q` in any case, as the backend filters. */
    ok: http.get(list, ({ request }) => {
      const q = new URL(request.url).searchParams.get("q")?.toLowerCase() ?? "";
      return HttpResponse.json<GameRead[]>(
        games.filter((game) => game.name.toLowerCase().includes(q)),
      );
    }),
    empty: http.get(list, () => HttpResponse.json<GameRead[]>([])),
    loading: http.get(list, staysLoading()),
    unreachable: http.get(list, () => HttpResponse.error()),
  },
  create: {
    /** Saves nothing: answers with the sent game as if it were stored. */
    ok: http.post<never, GameCreate>(list, async ({ request }) => {
      return HttpResponse.json<GameRead>(
        { ...NEW_GAME, ...(await request.json()) },
        { status: 201 },
      );
    }),
    invalid: http.post(list, () =>
      invalidBody("name", "String should have at least 1 character", "string_too_short"),
    ),
    ruleViolation: http.post(list, () => ruleViolation("the base game is itself an expansion")),
  },
  get: {
    ok: http.get(one, ({ params }) => {
      const game = games.find((candidate) => candidate.id === Number(params.gameId));
      return game ? HttpResponse.json<GameRead>(game) : gameNotFound(params.gameId);
    }),
    notFound: http.get(one, ({ params }) => gameNotFound(params.gameId)),
    loading: http.get(one, staysLoading()),
    unreachable: http.get(one, () => HttpResponse.error()),
  },
  update: {
    /** Saves nothing: answers with the fixture game with the sent fields changed. */
    ok: http.patch<{ gameId: string }, GameUpdate>(one, async ({ params, request }) => {
      const game = games.find((candidate) => candidate.id === Number(params.gameId));
      if (!game) {
        return gameNotFound(params.gameId);
      }
      // A field sent as null clears it; the backend refuses null for the required ones.
      const changed = { ...game, ...(await request.json()) } as GameRead;
      return HttpResponse.json<GameRead>(changed);
    }),
    notFound: http.patch(one, ({ params }) => gameNotFound(params.gameId)),
    ruleViolation: http.patch(one, () =>
      ruleViolation("a game with expansions cannot become an expansion"),
    ),
  },
  delete: {
    ok: http.delete(one, noContent),
    notFound: http.delete(one, ({ params }) => gameNotFound(params.gameId)),
    loading: http.delete(one, staysLoading()),
    unreachable: http.delete(one, () => HttpResponse.error()),
  },
};
