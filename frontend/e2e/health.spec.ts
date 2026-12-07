import { expect, test } from "@playwright/test";

test("no connection banner shows while the backend and database are up", async ({ page }) => {
  const health = page.waitForResponse((response) => response.url().endsWith("/api/health"));

  await page.goto("/");

  expect((await health).status()).toBe(200);
  await expect(page.getByRole("alert", { name: "Connection problem" })).toHaveCount(0);
});
