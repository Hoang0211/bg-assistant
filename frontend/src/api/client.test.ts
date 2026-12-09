import { delay, http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, API_URL, ApiError, NetworkError, REQUEST_TIMEOUT_MS, unwrap } from "@/api/client";
import { server } from "@/mocks/server";

const gameUrl = `${API_URL}/api/games/:gameId`;

function getGame() {
  return api.GET("/api/games/{game_id}", { params: { path: { game_id: 7 } } });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("unwrap", () => {
  it("returns the body of a successful response", async () => {
    server.use(http.get(gameUrl, () => HttpResponse.json({ id: 7, name: "Catan" })));

    expect(await unwrap(getGame())).toEqual({ id: 7, name: "Catan" });
  });

  it("returns nothing for a response without a body", async () => {
    server.use(http.delete(gameUrl, () => new HttpResponse(null, { status: 204 })));

    const deleted = api.DELETE("/api/games/{game_id}", { params: { path: { game_id: 7 } } });

    expect(await unwrap(deleted)).toBeUndefined();
  });

  it("throws an ApiError with the backend's detail as its message", async () => {
    server.use(
      http.get(gameUrl, () => HttpResponse.json({ detail: "Game 7 not found." }, { status: 404 })),
    );

    const error = await unwrap(getGame()).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 404,
      body: { detail: "Game 7 not found." },
      message: "Game 7 not found.",
    });
  });

  it("throws an ApiError with the status as its message when the detail isn't text", async () => {
    const body = { detail: [{ loc: ["path", "game_id"], msg: "Input should be > 0", type: "x" }] };
    server.use(http.get(gameUrl, () => HttpResponse.json(body, { status: 422 })));

    await expect(unwrap(getGame())).rejects.toMatchObject({
      status: 422,
      body,
      message: "The backend answered 422.",
    });
  });

  it("throws an ApiError for an error response without a body", async () => {
    server.use(
      http.get(
        gameUrl,
        () => new HttpResponse(null, { status: 500, headers: { "Content-Length": "0" } }),
      ),
    );

    await expect(unwrap(getGame())).rejects.toMatchObject({
      status: 500,
      message: "The backend answered 500.",
    });
  });
});

describe("api", () => {
  it("throws a NetworkError, keeping fetch's error, when the backend can't be reached", async () => {
    server.use(http.get(gameUrl, () => HttpResponse.error()));

    const error = await getGame().catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBeInstanceOf(TypeError);
  });

  it("gives up when the backend doesn't start answering in time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    server.use(
      http.get(gameUrl, async () => {
        await delay("infinite");
        return HttpResponse.json({});
      }),
    );

    const request = expect(getGame()).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

    await request;
  });

  it("lets a streamed body run past the timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // A real fetch, unlike MSW, stops reading the body once its signal aborts.
    const fakeFetch = vi.fn<typeof fetch>(() => Promise.resolve(new Response("data: first\n\n")));
    vi.stubGlobal("fetch", fakeFetch);

    await api.POST("/api/chat/{conversation_id}/messages", {
      params: { path: { conversation_id: 1 } },
      body: { text: "Hi!" },
      parseAs: "stream",
    });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 2);

    const [[, init]] = fakeFetch.mock.calls;
    expect(init?.signal?.aborted).toBe(false);
  });

  it("stops when the caller cancels the request", async () => {
    server.use(
      http.get(gameUrl, async () => {
        await delay("infinite");
        return HttpResponse.json({});
      }),
    );
    const controller = new AbortController();

    const request = api.GET("/api/games/{game_id}", {
      params: { path: { game_id: 7 } },
      signal: controller.signal,
    });
    controller.abort();

    await expect(request).rejects.toMatchObject({ name: "AbortError" });
  });
});
