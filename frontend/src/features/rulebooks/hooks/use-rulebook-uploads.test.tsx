import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError } from "@/api/client";
import type { RulebookRead } from "@/api/types";
import { gameRulebooksQuery } from "@/features/rulebooks/api/queries";
import { useRulebookUploads, type Upload } from "@/features/rulebooks/hooks/use-rulebook-uploads";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";

// The request itself is sendRulebook's, checked in a story and the e2e upload; here it only
// answers, so these tests cover what the hook does with each answer. duplicateOf stays real.
const { sendRulebook } = vi.hoisted(() => ({ sendRulebook: vi.fn() }));
vi.mock("@/features/rulebooks/api/uploads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/rulebooks/api/uploads")>()),
  sendRulebook,
}));

const CATAN = 1;
const AZUL = 3;
const SAVED: RulebookRead = { ...rulebooks[0], id: 100, status: "uploaded" };
const DUPLICATE_OF_CATAN = new ApiError(422, {
  detail: "this PDF is already in the library, for Catan",
  duplicate_of: { rulebook_id: 1, game_id: CATAN, name: "Catan" },
});
const UNREACHABLE = new NetworkError(new TypeError("Failed to fetch"));

function pdf(name = "rules.pdf", type = "application/pdf") {
  return new File(["%PDF-1.7"], name, { type });
}

/** A PDF that reports `size` bytes, without holding that many. */
function sizedPdf(size: number) {
  const file = pdf();
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function renderUploads(client: QueryClient = createTestQueryClient()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useRulebookUploads(), { wrapper }).result;
}

/** Each upload's file name and state, and for a failure its message and whether it can be retried. */
function summary(uploads: Upload[]) {
  return uploads.map((upload) =>
    upload.state === "failed"
      ? [upload.file.name, upload.state, upload.message, upload.retryable]
      : [upload.file.name, upload.state],
  );
}

beforeEach(() => {
  sendRulebook.mockReset();
  sendRulebook.mockResolvedValue(SAVED);
});

describe("useRulebookUploads", () => {
  it("sends every file at once, to the game", () => {
    // Never answered, so both are sent without waiting for the other.
    sendRulebook.mockReturnValue(new Promise(() => {}));
    const result = renderUploads();
    const [a, b] = [pdf("a.pdf"), pdf("b.pdf")];

    act(() => result.current.add(CATAN, [a, b]));

    expect(sendRulebook.mock.calls).toEqual([
      [CATAN, a],
      [CATAN, b],
    ]);
    expect(summary(result.current.uploads)).toEqual([
      ["a.pdf", "uploading"],
      ["b.pdf", "uploading"],
    ]);
  });

  it("marks a file saved, and marks the rulebook lists out of date", async () => {
    const client = createTestQueryClient();
    client.setQueryData(gameRulebooksQuery(CATAN).queryKey, []);
    const result = renderUploads(client);

    act(() => result.current.add(CATAN, [pdf()]));

    await waitFor(() => expect(summary(result.current.uploads)).toEqual([["rules.pdf", "saved"]]));
    expect(client.getQueryState(gameRulebooksQuery(CATAN).queryKey)?.isInvalidated).toBe(true);
  });

  it("gives each file its own result", async () => {
    sendRulebook.mockImplementation((_gameId: number, file: File) =>
      file.name === "a.pdf" ? Promise.resolve(SAVED) : Promise.reject(UNREACHABLE),
    );
    const result = renderUploads();

    act(() => result.current.add(AZUL, [pdf("a.pdf"), pdf("b.pdf")]));

    await waitFor(() =>
      expect(summary(result.current.uploads)).toEqual([
        ["a.pdf", "saved"],
        [
          "b.pdf",
          "failed",
          "Can't reach the backend. Check that it's running, then try again.",
          true,
        ],
      ]),
    );
  });

  it("checks each file before sending it, and sends only those that pass", () => {
    const result = renderUploads();

    act(() =>
      result.current.add(CATAN, [pdf("notes.txt", "text/plain"), sizedPdf(51 * 1024 * 1024)]),
    );

    expect(summary(result.current.uploads)).toEqual([
      ["notes.txt", "failed", "Not a PDF.", false],
      ["rules.pdf", "failed", "Over 50 MB, the largest rulebook the app takes.", false],
    ]);
    expect(sendRulebook).not.toHaveBeenCalled();
  });

  it("counts a duplicate of the game's own rulebook as saved", async () => {
    // An earlier upload of it to Catan worked, though its answer was lost.
    sendRulebook.mockRejectedValue(DUPLICATE_OF_CATAN);
    const client = createTestQueryClient();
    client.setQueryData(gameRulebooksQuery(CATAN).queryKey, []);
    const result = renderUploads(client);

    act(() => result.current.add(CATAN, [pdf()]));

    await waitFor(() => expect(summary(result.current.uploads)).toEqual([["rules.pdf", "saved"]]));
    expect(client.getQueryState(gameRulebooksQuery(CATAN).queryKey)?.isInvalidated).toBe(true);
  });

  it("names the game a duplicate of another game's rulebook belongs to, with no retry", async () => {
    sendRulebook.mockRejectedValue(DUPLICATE_OF_CATAN);
    const client = createTestQueryClient();
    client.setQueryData(gameRulebooksQuery(AZUL).queryKey, []);
    const result = renderUploads(client);

    act(() => result.current.add(AZUL, [pdf()]));

    await waitFor(() => expect(result.current.uploads[0].state).toBe("failed"));
    expect(result.current.uploads[0]).toMatchObject({
      message: "Already in your library, for Catan.",
      retryable: false,
      duplicateOf: { rulebook_id: 1, game_id: CATAN, name: "Catan" },
    });
    expect(client.getQueryState(gameRulebooksQuery(AZUL).queryKey)?.isInvalidated).toBe(false);
  });

  it.each([
    ["too large", new ApiError(413, { detail: "the PDF is over 50 MB" }), "the PDF is over 50 MB"],
    [
      "unreadable",
      new ApiError(422, { detail: "the file is not a readable PDF" }),
      "the file is not a readable PDF",
    ],
  ])(
    "gives the backend's reason for a file it refused as %s, with no retry",
    async (_case, error, message) => {
      sendRulebook.mockRejectedValue(error);
      const result = renderUploads();

      act(() => result.current.add(AZUL, [pdf()]));

      await waitFor(() =>
        expect(summary(result.current.uploads)).toEqual([["rules.pdf", "failed", message, false]]),
      );
      expect(result.current.uploads[0]).not.toHaveProperty("duplicateOf", expect.anything());
    },
  );

  it.each([
    [
      "the backend can't be reached",
      UNREACHABLE,
      "Can't reach the backend. Check that it's running, then try again.",
    ],
    ["the backend fails", new ApiError(500, undefined), "The backend answered 500."],
  ])("can retry a file when %s", async (_case, error, message) => {
    sendRulebook.mockRejectedValue(error);
    const result = renderUploads();

    act(() => result.current.add(AZUL, [pdf()]));

    await waitFor(() =>
      expect(summary(result.current.uploads)).toEqual([["rules.pdf", "failed", message, true]]),
    );
  });

  it("sends a retried file again, and marks it saved once it goes through", async () => {
    sendRulebook.mockRejectedValueOnce(UNREACHABLE);
    const result = renderUploads();
    const file = pdf();
    act(() => result.current.add(AZUL, [file]));
    await waitFor(() => expect(result.current.uploads[0].state).toBe("failed"));

    act(() => result.current.retry(result.current.uploads[0].key));

    expect(result.current.uploads[0].state).toBe("uploading");
    await waitFor(() => expect(summary(result.current.uploads)).toEqual([["rules.pdf", "saved"]]));
    expect(sendRulebook.mock.calls).toEqual([
      [AZUL, file],
      [AZUL, file],
    ]);
  });

  it("sends nothing when a file the backend refused is retried", async () => {
    sendRulebook.mockRejectedValue(new ApiError(422, { detail: "the file is not a readable PDF" }));
    const result = renderUploads();
    act(() => result.current.add(AZUL, [pdf()]));
    await waitFor(() => expect(result.current.uploads[0].state).toBe("failed"));

    act(() => result.current.retry(result.current.uploads[0].key));

    expect(sendRulebook).toHaveBeenCalledOnce();
    expect(result.current.uploads[0].state).toBe("failed");
  });

  it("removes only the file asked for", () => {
    const result = renderUploads();
    act(() => result.current.add(AZUL, [pdf("a.txt", "text/plain"), pdf("b.txt", "text/plain")]));

    act(() => result.current.remove(result.current.uploads[0].key));

    expect(result.current.uploads.map((upload) => upload.file.name)).toEqual(["b.txt"]);
  });

  it("keeps earlier files when more are added, each with its own key", () => {
    const result = renderUploads();

    act(() => result.current.add(AZUL, [pdf("a.txt", "text/plain")]));
    act(() => result.current.add(CATAN, [pdf("b.txt", "text/plain")]));

    expect(result.current.uploads.map(({ file, gameId }) => [file.name, gameId])).toEqual([
      ["a.txt", AZUL],
      ["b.txt", CATAN],
    ]);
    const [first, second] = result.current.uploads;
    expect(first.key).not.toBe(second.key);
  });
});
