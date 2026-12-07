import { expect, test } from "@playwright/test";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const BANNER = { name: "Connection problem" };

test("the page can reach the backend, and no banner shows while it is up", async ({ page }) => {
  const appCheck = page.waitForResponse("**/api/health");
  await page.goto("/");

  // Wait for the app's own check, so "no banner" is looked for once it has answered.
  const response = await appCheck;
  expect(response.url()).toBe(`${API_URL}/api/health`);
  expect(response.status()).toBe(200);
  // Playwright sees the 200 even when CORS then blocks the page from reading it, so the page fetches
  // the same URL itself: that fetch goes through the browser's CORS checks.
  const status = await page.evaluate(
    async (url) => (await fetch(`${url}/api/health`)).status,
    API_URL,
  );
  expect(status).toBe(200);
  await expect(page.getByRole("alert", BANNER)).toHaveCount(0);
});

test("the banner shows when the backend can't be reached", async ({ page }) => {
  await page.route("**/api/health", (route) => route.abort());

  await page.goto("/games");

  await expect(page.getByRole("alert", BANNER)).toContainText(`The backend at ${API_URL}`);
});

test("the banner shows when the backend can't reach the database", async ({ page }) => {
  await page.route("**/api/health", (route) =>
    route.fulfill({ status: 503, json: { status: "degraded", database: "unreachable" } }),
  );

  await page.goto("/rulebooks");

  await expect(page.getByRole("alert", BANNER)).toContainText(
    "The backend can't reach the database",
  );
});
