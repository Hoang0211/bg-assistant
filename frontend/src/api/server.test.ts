import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unwrap } from "@/api/client";
import { server } from "@/mocks/server";

// The real package throws outside a server build; Next.js swaps it for an empty module there.
vi.mock("server-only", () => ({}));

async function loadServerApi() {
  vi.resetModules();
  const { serverApi } = await import("@/api/server");
  return serverApi;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("serverApi", () => {
  it("calls the backend at API_URL", async () => {
    vi.stubEnv("API_URL", "http://backend:8000");
    server.use(
      http.get("http://backend:8000/api/health", () =>
        HttpResponse.json({ status: "ok", database: "ok" }),
      ),
    );
    const serverApi = await loadServerApi();

    expect(await unwrap(serverApi.GET("/api/health"))).toEqual({ status: "ok", database: "ok" });
  });

  it("calls the backend on localhost when API_URL isn't set", async () => {
    vi.stubEnv("API_URL", undefined);
    const serverApi = await loadServerApi();

    // The default handlers answer on localhost.
    expect(await unwrap(serverApi.GET("/api/health"))).toEqual({ status: "ok", database: "ok" });
  });
});
