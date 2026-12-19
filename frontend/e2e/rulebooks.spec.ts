import { expect, test } from "@playwright/test";
import { addRulebook, API_URL, createGame, pdf, unique, waitUntilReady } from "./library";

test("renames a rulebook in the library's list, moves it to another game and deletes it", async ({
  page,
  request,
}) => {
  const game = await createGame(request, unique("Game"));
  const target = await createGame(request, unique("Target game"));
  const file = pdf(unique("rules"));
  const rulebook = await addRulebook(request, game.id, file);
  await waitUntilReady(request, rulebook.id);
  const newName = `${unique("renamed")}.pdf`;

  await page.goto("/rulebooks");
  await page.getByRole("button", { name: `Rename ${file.name}` }).click();
  await page.getByRole("textbox", { name: "Rulebook name" }).fill(newName);
  await page.getByRole("button", { name: "Save" }).click();

  const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: newName }) });
  await expect(row).toBeVisible();

  await row.getByRole("button", { name: `Move ${newName}` }).click();
  await page.getByRole("combobox", { name: `Move ${newName} to` }).selectOption(target.name);
  await page.getByRole("button", { name: "Move", exact: true }).click();

  await expect(row.getByRole("link", { name: target.name })).toBeVisible();

  await row.getByRole("button", { name: `Delete ${newName}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();

  // The dialog closes once the delete succeeds. While it's open, the page behind it is hidden from
  // the accessibility tree, so the link would seem gone before the delete had finished.
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(page.getByRole("link", { name: newName })).toHaveCount(0);
  const left = await (await request.get(`${API_URL}/api/rulebooks`)).json();
  expect(left).not.toContainEqual(expect.objectContaining({ id: rulebook.id }));
});

test("a rulebook's page turns its PDF's pages, and saves an edit to its text", async ({
  page,
  request,
}) => {
  const game = await createGame(request, unique("Game"));
  const rulebook = await addRulebook(request, game.id, pdf(unique("rules"), 3));
  await waitUntilReady(request, rulebook.id);

  // Opened at a page, as a citation opens it.
  await page.goto(`/rulebooks/${rulebook.id}?page=2`);
  await expect(page.getByText("Page 2 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Page 3 of 3")).toBeVisible();
  await expect(page).toHaveURL(`/rulebooks/${rulebook.id}?page=3`);

  await page.getByRole("tab", { name: "Text" }).click();
  const text = page.getByRole("textbox", { name: "Rulebook text" });
  await expect(text).toHaveValue(/<!-- page 3 -->\n\n## Rules\n\nThe fake model's text/);
  const edited = `${await text.inputValue()}\nA fix typed in the editor.\n`;
  await text.fill(edited);
  await page.getByRole("button", { name: "Save" }).click();

  // Saved, and queued to be chunked from the edit; then ready again, keeping it.
  await expect(page.getByText("Editing is off until the rulebook is ingested.")).toBeVisible();
  await waitUntilReady(request, rulebook.id);
  await page.reload();
  await page.getByRole("tab", { name: "Text" }).click();
  await expect(page.getByRole("textbox", { name: "Rulebook text" })).toHaveValue(edited);
});

test("a save that leaves a page empty makes the rulebook incomplete, and Retry reads it", async ({
  page,
  request,
}) => {
  const game = await createGame(request, unique("Game"));
  const rulebook = await addRulebook(request, game.id, pdf(unique("rules"), 3));
  await waitUntilReady(request, rulebook.id);

  await page.goto(`/rulebooks/${rulebook.id}`);
  await page.getByRole("tab", { name: "Text" }).click();
  const text = page.getByRole("textbox", { name: "Rulebook text" });
  await expect(text).toHaveValue(/<!-- page 2 -->\n\n## Rules/);
  // Page 2's text deleted, leaving its line.
  await text.fill(
    (await text.inputValue()).replace(/(<!-- page 2 -->\n)[\s\S]*?(\n<!-- page 3 -->)/, "$1$2"),
  );
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save anyway" }).click();

  // Not searched, and not queued: a save never has the model read a page.
  await expect(page.getByRole("status")).toHaveText(
    "Saved. Page 2 is still to read: use Retry, or type it in.",
  );
  await expect(page.getByText("Incomplete", { exact: true })).toBeVisible();
  await expect(
    page.getByText("1 of 3 pages isn't read yet, so it can't be searched."),
  ).toBeVisible();
  // An unread page opens the PDF tab at that page.
  await page.getByRole("button", { name: "Page 2" }).click();
  await expect(page.getByText("Page 2 of 3")).toBeVisible();
  await expect(page).toHaveURL(`/rulebooks/${rulebook.id}?page=2`);

  await page.getByRole("button", { name: "Retry: read 1 page" }).click();

  await waitUntilReady(request, rulebook.id);
  await page.reload();
  await page.getByRole("tab", { name: "Text" }).click();
  await expect(page.getByRole("textbox", { name: "Rulebook text" })).toHaveValue(
    /<!-- page 2 -->\n\n## Rules\n\nThe fake model's text/,
  );
});
