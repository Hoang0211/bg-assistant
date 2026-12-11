import { expect, test } from "@playwright/test";

test("the header moves between the sections and marks the current one", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(page).toHaveTitle("Chat · Board Game Assistant");
  await expect(nav.getByRole("link", { name: "Chat" })).toHaveAttribute("aria-current", "page");

  // Ends back on Chat, so moving to it from another section is checked too.
  for (const [section, heading] of [
    ["Games", "Games"],
    ["Rulebooks", "Rulebooks"],
    ["Chat", "New chat"],
  ]) {
    await nav.getByRole("link", { name: section }).click();

    await expect(page).toHaveTitle(`${section} · Board Game Assistant`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(nav.locator('[aria-current="page"]')).toHaveText(section);
  }
});

test("/chat opens a new chat", async ({ page }) => {
  await page.goto("/chat");

  await expect(page).toHaveURL("/");
});
