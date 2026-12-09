import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { http, HttpResponse } from "msw";
import { expect, waitFor, within } from "storybook/test";
import { NewGame } from "@/features/games/views/new-game";
import { gameHandlers } from "@/mocks/games";
import { ruleViolation, url } from "@/mocks/responses";

function pdf(name: string) {
  return new File(["%PDF-1.7"], name, { type: "application/pdf" });
}

const meta = {
  title: "Games/Views/NewGame",
  component: NewGame,
} satisfies Meta<typeof NewGame>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The empty form. */
export const Empty: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByLabelText("Name")).toHaveValue("");
  },
};

// What the Saved story's upload mock received, reset before the story runs.
let sent: { path: string; file: FormDataEntryValue | null }[] = [];

/**
 * A game saved with three PDFs: each is sent as the form's `file` field to the new game's
 * rulebooks, and the page shows how each went. One is added, one is already this game's (so it
 * counts as added), and one is another game's.
 */
export const SavedWithRulebooks: Story = {
  beforeEach({ msw }) {
    sent = [];
    msw.use(
      http.post(url("/games/:gameId/rulebooks"), async ({ request }) => {
        const file = (await request.formData()).get("file");
        sent.push({ path: new URL(request.url).pathname, file });
        const name = file instanceof File ? file.name : "";
        if (name === "azul-rules.pdf") {
          return ruleViolation("this PDF is already in the library, for Azul", {
            duplicate_of: { rulebook_id: 7, game_id: 100, name: "Azul" },
          });
        }
        if (name === "catan-rules.pdf") {
          return ruleViolation("this PDF is already in the library, for Catan", {
            duplicate_of: { rulebook_id: 1, game_id: 1, name: "Catan" },
          });
        }
        return HttpResponse.json({}, { status: 201 });
      }),
    );
  },
  async play({ canvas, userEvent }) {
    await userEvent.type(await canvas.findByLabelText("Name"), "Azul");
    await userEvent.upload(canvas.getByLabelText("Add rulebooks"), [
      pdf("azul-faq.pdf"),
      pdf("azul-rules.pdf"),
      pdf("catan-rules.pdf"),
    ]);
    await userEvent.click(canvas.getByRole("button", { name: "Add game" }));

    const uploads = await canvas.findByRole("list", { name: "Uploads" });
    await waitFor(() => expect(within(uploads).queryByText("Uploading…")).toBeNull());
    await expect(sent.map(({ path }) => path)).toEqual([
      "/api/games/100/rulebooks",
      "/api/games/100/rulebooks",
      "/api/games/100/rulebooks",
    ]);
    await expect(sent.every(({ file }) => file instanceof File)).toBe(true);
    await expect(within(uploads).getAllByText("Added")).toHaveLength(2);
    await expect(within(uploads).getByRole("link", { name: "Catan" })).toBeInTheDocument();
  },
};

/** The library is loading, for as long as the story stays open. */
export const Loading: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.list.loading);
  },
};

/** The library can't be loaded: the reason, and a way to try again. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(gameHandlers.list.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  },
};
