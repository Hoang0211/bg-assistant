import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { http, HttpResponse } from "msw";
import { expect, waitFor, within } from "storybook/test";
import { GameRulebooks } from "@/features/rulebooks/components/game-rulebooks";
import { url } from "@/mocks/responses";
import { rulebookHandlers } from "@/mocks/rulebooks";

const CATAN = 1;
const SEAFARERS = 2;
const AZUL = 3;
const PANDEMIC = 4;

function pdf(name: string) {
  return new File(["%PDF-1.7"], name, { type: "application/pdf" });
}

const meta = {
  title: "Rulebooks/Components/GameRulebooks",
  component: GameRulebooks,
  args: { gameId: CATAN },
} satisfies Meta<typeof GameRulebooks>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A rulebook being parsed and one ready. */
export const ParsingAndReady: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole("link", { name: "catan-rules.pdf" })).toBeInTheDocument();
  },
};

/** A rulebook whose ingest failed and one waiting for its turn. */
export const FailedAndWaiting: Story = {
  args: { gameId: AZUL },
  async play({ canvas }) {
    await expect(await canvas.findByText("Failed")).toBeInTheDocument();
  },
};

/** Ready, with a warning about a page that kept no text. */
export const EmptyPages: Story = {
  args: { gameId: SEAFARERS },
  async play({ canvas }) {
    await expect(await canvas.findByText("No text was kept on page 8.")).toBeInTheDocument();
  },
};

/** A game with no rulebooks yet. */
export const Empty: Story = {
  args: { gameId: PANDEMIC },
  async play({ canvas }) {
    await expect(await canvas.findByText(/No rulebooks yet/)).toBeInTheDocument();
  },
};

/** The rulebooks are loading, for as long as the story stays open. */
export const Loading: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.listForGame.loading);
  },
};

/** The backend can't be reached: the reason, and a way to try again. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.listForGame.unreachable);
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Couldn't load the rulebooks");
  },
};

// What the Uploaded story's mock received, reset before the story runs.
let sent: { path: string; file: FormDataEntryValue | null } | undefined;

/**
 * A PDF picked and saved: it's sent as the form's `file` field to the game's rulebooks, then
 * leaves the uploads, since the list above shows it. This checks the request in a real browser.
 */
export const Uploaded: Story = {
  args: { gameId: AZUL },
  beforeEach({ msw }) {
    sent = undefined;
    msw.use(
      http.post(url("/games/:gameId/rulebooks"), async ({ request }) => {
        sent = {
          path: new URL(request.url).pathname,
          file: (await request.formData()).get("file"),
        };
        return HttpResponse.json({}, { status: 201 });
      }),
    );
  },
  async play({ canvas, userEvent }) {
    await canvas.findByRole("link", { name: "azul-rules.pdf" });
    await userEvent.upload(canvas.getByLabelText("Add rulebooks"), pdf("azul-faq.pdf"));
    await waitFor(() => expect(sent?.path).toBe("/api/games/3/rulebooks"));
    await expect(sent?.file).toBeInstanceOf(File);
    await expect((sent?.file as File).name).toBe("azul-faq.pdf");
    await waitFor(() => expect(canvas.queryByRole("list", { name: "Uploads" })).toBeNull());
  },
};

/** A PDF picked and sent, not yet answered. */
export const Uploading: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.add.loading);
  },
  async play({ canvas, userEvent }) {
    await canvas.findByRole("link", { name: "catan-rules.pdf" });
    await userEvent.upload(canvas.getByLabelText("Add rulebooks"), pdf("catan-faq.pdf"));
    await expect(await canvas.findByText("Uploading…")).toBeInTheDocument();
  },
};

/** A PDF already in the library for another game: named, with a link to that game. */
export const UploadDuplicate: Story = {
  args: { gameId: AZUL },
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.add.duplicate);
  },
  async play({ canvas, userEvent }) {
    await canvas.findByRole("link", { name: "azul-rules.pdf" });
    await userEvent.upload(canvas.getByLabelText("Add rulebooks"), pdf("catan-rules.pdf"));
    const uploads = await canvas.findByRole("list", { name: "Uploads" });
    await expect(await within(uploads).findByRole("link", { name: "Catan" })).toBeInTheDocument();
  },
};

/** An upload that failed on the way: the reason, with Retry. */
export const UploadUnreachable: Story = {
  beforeEach({ msw }) {
    msw.use(rulebookHandlers.add.unreachable);
  },
  async play({ canvas, userEvent }) {
    await canvas.findByRole("link", { name: "catan-rules.pdf" });
    await userEvent.upload(canvas.getByLabelText("Add rulebooks"), pdf("catan-faq.pdf"));
    await expect(
      await canvas.findByRole("button", { name: "Retry catan-faq.pdf" }),
    ).toBeInTheDocument();
  },
};
