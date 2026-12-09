import { expect, test } from "@playwright/test";
import { addRulebook, API_URL, createGame, pdf, unique } from "./library";

test("adds a game with its rulebooks, which are read, and says which is another game's", async ({
  page,
  request,
}) => {
  // A rulebook already in the library, for another game.
  const other = await createGame(request, unique("Other game"));
  const taken = pdf(unique("taken-rules"));
  await addRulebook(request, other.id, taken);
  const name = unique("New game");
  const rules = pdf(unique("rules"));

  await page.goto("/games/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Add rulebooks").setInputFiles([rules, taken]);
  await page.getByRole("button", { name: "Add game" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${name} is in your library`);
  const uploads = page.getByRole("list", { name: "Uploads" }).getByRole("listitem");
  await expect(uploads.filter({ hasText: rules.name })).toContainText("Added");
  await expect(uploads.filter({ hasText: taken.name })).toContainText(
    `Already in your library, for ${other.name}.`,
  );

  await page.getByRole("link", { name: `Go to ${name}` }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  // The game's page asks again until the rulebook has been read.
  await expect(page.getByRole("listitem").filter({ hasText: rules.name })).toContainText("Ready", {
    timeout: 90_000,
  });
  await expect(page.getByRole("listitem").filter({ hasText: taken.name })).toHaveCount(0);
});

test("edits a game, then deletes it", async ({ page, request }) => {
  const game = await createGame(request, unique("Game"));
  const renamed = unique("Renamed game");

  await page.goto(`/games/${game.id}`);
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Name", { exact: true }).fill(renamed);
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page).toHaveURL(`/games/${game.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(renamed);

  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();

  await expect(page).toHaveURL("/games");
  expect((await request.get(`${API_URL}/api/games/${game.id}`)).status()).toBe(404);
});
