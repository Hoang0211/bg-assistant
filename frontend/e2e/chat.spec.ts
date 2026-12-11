import { expect, type Page, test } from "@playwright/test";
import { addRulebook, createGame, pdf, unique, waitUntilReady } from "./library";

// The stack's fake LLM scripts the chat from the message (backend/app/llm/scripted.py): it asks
// which game when several match the message, cites the first excerpt a search finds, offers a web
// search for a question that says "online", and recommends on "recommend".

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

/** The chat's link in the sidebar's list. */
function listed(page: Page, title: string) {
  return page.getByRole("navigation", { name: "Chats" }).getByRole("link", { name: title });
}

test("a new chat asks which game is meant, then answers citing a page that opens the rulebook there", async ({
  page,
  request,
}) => {
  const name = unique("Harbor");
  await createGame(request, name);
  const junior = await createGame(request, `${name} Junior`);
  // One page, so the excerpt cited is on page 1: each page of a fake parse has the same text.
  const rulebook = await addRulebook(request, junior.id, pdf(unique("rules"), 1));
  await waitUntilReady(request, rulebook.id);
  const question = `How do I win at ${name}?`;

  await page.goto("/");
  await send(page, question);

  // Once the first reply ends, the new chat opens at its own address, still asking.
  await expect(page).toHaveURL(/\/chat\/\d+$/);
  await expect(listed(page, question)).toHaveAttribute("aria-current", "page");
  const answers = page.getByRole("group", { name: "Quick answers" });
  await expect(answers.getByRole("button", { name, exact: true })).toBeVisible();
  await answers.getByRole("button", { name: junior.name }).click();

  const citation = page.getByRole("link", { name: `[${junior.name} p. 1]` });
  await expect(citation).toHaveAttribute("href", `/rulebooks/${rulebook.id}?page=1`);

  // A citation opens in a new tab, so the chat stays as it is.
  const opened = page.waitForEvent("popup");
  await citation.click();
  const rulebookPage = await opened;
  await expect(rulebookPage.getByText("Page 1 of 1")).toBeVisible();
});

test("a recommendation shows the games that fit, each linking to its page", async ({
  page,
  request,
}) => {
  const genre = unique("genre");
  const game = await createGame(request, unique("Duel"), {
    min_players: 2,
    max_players: 2,
    genres: [genre],
  });
  const message = `Recommend a ${genre} game for 2 players`;

  await page.goto("/");
  await send(page, message);

  const cards = page.getByRole("list", { name: "Recommended games" });
  await expect(cards.getByRole("link").filter({ hasText: game.name })).toHaveAttribute(
    "href",
    `/games/${game.id}`,
  );
  await expect(listed(page, message)).toBeVisible();
});

test("a question the rulebook doesn't cover is answered from the web once agreed to", async ({
  page,
  request,
}) => {
  const game = await createGame(request, unique("Lighthouse"));
  const question = "Can I play this online?";

  await page.goto("/");
  await page.getByRole("combobox", { name: "Game" }).selectOption(game.name);
  await send(page, question);

  await page
    .getByRole("group", { name: "Quick answers" })
    .getByRole("button", { name: "Search the web" })
    .click();

  await expect(page.getByText("From the web, not your rulebook:")).toBeVisible();
  await expect(page.getByRole("link", { name: "The publisher's FAQ" })).toHaveAttribute(
    "href",
    "https://example.com/faq",
  );
  await expect(listed(page, question)).toBeVisible();
});
