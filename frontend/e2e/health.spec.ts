import { expect, test } from "@playwright/test";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const BANNER = { name: "Connection problem" };

test("the page can reach the backend, and no banner shows while it is up", async ({ page }) => {
  await page.goto("/");

  // A fetch made by the page goes through the browser's CORS checks; Playwright's own view of the
  // network would show the backend's 200 even when the browser then blocks the page from reading it.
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
