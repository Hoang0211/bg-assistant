import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_URL, REQUEST_TIMEOUT_MS } from "@/api/client";
import {
  FAILING_POLL_MS,
  HEALTHY_POLL_MS,
  HealthBanner,
} from "@/features/health/components/health-banner";
import { createQueryClient, createTestQueryClient } from "@/lib/query-client";
import { healthHandlers } from "@/mocks/health";
import { server } from "@/mocks/server";

const BANNER = { name: "Connection problem" };

/** Render the banner and wait until its first health check has finished. */
async function renderChecked() {
  const client = createTestQueryClient();
  render(
    <QueryClientProvider client={client}>
      <HealthBanner />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.getQueryState(["health"])?.fetchStatus).toBe("idle"));
}

afterEach(() => {
  vi.useRealTimers();
});

describe("HealthBanner", () => {
  it("shows nothing while the backend and database are up", async () => {
    await renderChecked();

    expect(screen.queryByRole("alert", BANNER)).not.toBeInTheDocument();
  });

  it("shows nothing before the first check has answered", () => {
    server.use(healthHandlers.checking);

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <HealthBanner />
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("alert", BANNER)).not.toBeInTheDocument();
  });

  it("says the database is down when the backend answers 503", async () => {
    server.use(healthHandlers.degraded);

    await renderChecked();

    expect(screen.getByRole("alert", BANNER)).toHaveTextContent(
      "The backend can't reach the database",
    );
  });

  it.each([
    ["can't be reached", healthHandlers.unreachable],
    [
      "fails",
      http.get(
        `${API_URL}/api/health`,
        () => new HttpResponse("Internal Server Error", { status: 500 }),
      ),
    ],
    [
      "is behind a proxy answering 503 in plain text",
      http.get(
        `${API_URL}/api/health`,
        () => new HttpResponse("Service Unavailable", { status: 503 }),
      ),
    ],
    [
      "answers 503 without its health body",
      http.get(`${API_URL}/api/health`, () =>
        HttpResponse.json({ detail: "Service Unavailable" }, { status: 503 }),
      ),
    ],
    [
      "is behind a proxy answering 503 in JSON with a status of its own",
      http.get(`${API_URL}/api/health`, () =>
        HttpResponse.json({ status: 503, error: "Service Unavailable" }, { status: 503 }),
      ),
    ],
  ])("names the backend's URL when it %s", async (_case, handler) => {
    server.use(handler);

    await renderChecked();

    expect(screen.getByRole("alert", BANNER)).toHaveTextContent(
      `The backend at ${API_URL} isn't responding`,
    );
  });

  it("shows the banner on the first failed check, without the app's retry", async () => {
    let checks = 0;
    server.use(
      http.get(`${API_URL}/api/health`, () => {
        checks += 1;
        return HttpResponse.error();
      }),
    );
    // The app's client retries failed queries; the banner's own polling replaces that.
    render(
      <QueryClientProvider client={createQueryClient()}>
        <HealthBanner />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("alert", BANNER)).toBeInTheDocument();
    expect(checks).toBe(1);
  });

  it("shows the banner when the backend doesn't answer in time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(healthHandlers.timesOut);
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <HealthBanner />
      </QueryClientProvider>,
    );

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

    expect(await screen.findByRole("alert", BANNER)).toHaveTextContent("isn't responding");
  });

  it("checks again slowly while everything is up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await renderChecked();
    server.use(healthHandlers.unreachable);

    await vi.advanceTimersByTimeAsync(FAILING_POLL_MS);
    expect(screen.queryByRole("alert", BANNER)).not.toBeInTheDocument();

    await vi.advanceTimersByTimeAsync(HEALTHY_POLL_MS - FAILING_POLL_MS);
    expect(await screen.findByRole("alert", BANNER)).toBeInTheDocument();
  });

  it("checks again quickly while something is down, and hides once it's back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Up first: after the failed check, the query still holds this good answer as its data.
    await renderChecked();
    server.use(healthHandlers.unreachable);
    await vi.advanceTimersByTimeAsync(HEALTHY_POLL_MS);
    expect(await screen.findByRole("alert", BANNER)).toBeInTheDocument();
    server.use(healthHandlers.ok);

    await vi.advanceTimersByTimeAsync(FAILING_POLL_MS);

    await waitFor(() => expect(screen.queryByRole("alert", BANNER)).not.toBeInTheDocument());
  });
});
