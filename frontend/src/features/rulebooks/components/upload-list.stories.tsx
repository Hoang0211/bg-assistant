import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn } from "storybook/test";
import type { Upload } from "@/features/rulebooks/hooks/use-rulebook-uploads";
import { UploadList } from "@/features/rulebooks/components/upload-list";

function pdf(name: string) {
  return new File(["%PDF-1.7"], name, { type: "application/pdf" });
}

const meta = {
  title: "Rulebooks/Components/UploadList",
  component: UploadList,
  args: { uploads: [], onRetry: fn(), onRemove: fn() },
} satisfies Meta<typeof UploadList>;

export default meta;
type Story = StoryObj<typeof meta>;

const uploads: Upload[] = [
  { key: 1, gameId: 3, file: pdf("azul-rules.pdf"), state: "uploading" },
  { key: 2, gameId: 3, file: pdf("azul-summary.pdf"), state: "saved" },
  {
    key: 3,
    gameId: 3,
    file: pdf("azul-faq.pdf"),
    state: "failed",
    message: "Can't reach the backend. Check that it's running, then try again.",
    retryable: true,
  },
  {
    key: 4,
    gameId: 3,
    file: pdf("scan.pdf"),
    state: "failed",
    message: "the file is not a readable PDF",
    retryable: false,
  },
  {
    key: 5,
    gameId: 3,
    file: pdf("catan-rules.pdf"),
    state: "failed",
    message: "Already in your library, for Catan.",
    retryable: false,
    duplicateOf: { rulebook_id: 1, game_id: 1, name: "Catan" },
  },
  {
    key: 6,
    gameId: 3,
    file: new File(["notes"], "notes.txt", { type: "text/plain" }),
    state: "failed",
    message: "Not a PDF.",
    retryable: false,
  },
];

/**
 * Every way a file can go: on its way, added (shown in the game form), failed in a way a retry may
 * fix, refused by the backend, a duplicate of another game's rulebook, and refused before sending.
 */
export const EveryState: Story = { args: { uploads } };

/** No files sent: nothing shows. */
export const Empty: Story = {};
