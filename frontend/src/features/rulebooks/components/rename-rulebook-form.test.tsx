import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RulebookRead } from "@/api/types";
import { gameRulebooksQuery } from "@/features/rulebooks/api/queries";
import { RenameRulebookForm } from "@/features/rulebooks/components/rename-rulebook-form";
import { createTestQueryClient } from "@/lib/query-client";
import { rulebooks } from "@/mocks/fixtures";
import { url } from "@/mocks/responses";
import { rulebookHandlers } from "@/mocks/rulebooks";
import { server } from "@/mocks/server";

const CATAN_RULES = rulebooks.find((rulebook) => rulebook.filename === "catan-rules.pdf")!;

/** Render the form for Catan's rulebook, with Catan's list cached; returns the client and onDone. */
function renderForm() {
  const client = createTestQueryClient();
  client.setQueryData(
    gameRulebooksQuery(1).queryKey,
    rulebooks.filter((rulebook) => rulebook.game_id === 1),
  );
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <RenameRulebookForm rulebook={CATAN_RULES} onDone={onDone} />
    </QueryClientProvider>,
  );
  return { client, onDone };
}

function field() {
  return screen.getByRole("textbox", { name: "Rulebook name" });
}

function rename(name: string) {
  fireEvent.change(field(), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

/** The PATCH requests sent from now on, each as its path and body. */
function sentPatches() {
  const patches: [string, unknown][] = [];
  server.events.on("request:start", async ({ request }) => {
    if (request.method === "PATCH") {
      patches.push([new URL(request.url).pathname, await request.clone().json()]);
    }
  });
  return patches;
}

/** Wait long enough for a request to have been sent, if one was going to be. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe("RenameRulebookForm", () => {
  it("starts from the rulebook's name, focused for typing", () => {
    renderForm();

    expect(field()).toHaveValue("catan-rules.pdf");
    expect(field()).toHaveFocus();
  });

  it("saves the trimmed name, shows it in the cached lists and closes", async () => {
    const patches = sentPatches();
    const { client, onDone } = renderForm();

    rename("  Catan base rules.pdf ");

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(patches).toEqual([["/api/rulebooks/1", { filename: "Catan base rules.pdf" }]]);
    expect(
      client
        .getQueryData<RulebookRead[]>(gameRulebooksQuery(1).queryKey)
        ?.map((rulebook) => rulebook.filename),
    ).toEqual(["catan-almanac.pdf", "Catan base rules.pdf"]);
    // A new name can change its place, so the list asks again for the backend's order.
    expect(client.getQueryState(gameRulebooksQuery(1).queryKey)?.isInvalidated).toBe(true);
  });

  it("closes without sending anything when the name hasn't changed", async () => {
    const patches = sentPatches();
    const { onDone } = renderForm();

    rename(" catan-rules.pdf ");

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    await settle();
    expect(patches).toEqual([]);
  });

  it.each([
    ["is empty", "   ", "Enter a name."],
    ["is over 255 characters", "a".repeat(256), "Keep the name to 255 characters."],
  ])("says what's wrong and sends nothing when the name %s", async (_case, name, message) => {
    const patches = sentPatches();
    const { onDone } = renderForm();

    rename(name);

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field()).toHaveAccessibleDescription(message);
    await settle();
    expect(patches).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("takes a name of exactly 255 characters", async () => {
    const { onDone } = renderForm();

    rename("a".repeat(255));

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("closes without saving on Cancel", async () => {
    const patches = sentPatches();
    const { onDone } = renderForm();
    fireEvent.change(field(), { target: { value: "other.pdf" } });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onDone).toHaveBeenCalledOnce();
    await settle();
    expect(patches).toEqual([]);
  });

  it("closes without saving on Escape", async () => {
    const patches = sentPatches();
    const { onDone } = renderForm();
    fireEvent.change(field(), { target: { value: "other.pdf" } });

    fireEvent.keyDown(field(), { key: "Escape" });

    expect(onDone).toHaveBeenCalledOnce();
    await settle();
    expect(patches).toEqual([]);
  });

  it("closes on no other key", () => {
    const { onDone } = renderForm();

    fireEvent.keyDown(field(), { key: "a" });

    expect(onDone).not.toHaveBeenCalled();
  });

  it("can't be saved twice while the first save is on its way", async () => {
    server.use(rulebookHandlers.update.loading);
    renderForm();

    rename("other.pdf");

    expect(await screen.findByRole("button", { name: "Saving…" })).toBeDisabled();
  });

  it("puts the backend's message for the name under the field, and stays open", async () => {
    server.use(rulebookHandlers.update.invalid);
    const { onDone } = renderForm();

    rename("other.pdf");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "String should have at most 255 characters",
    );
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says why the save failed when the backend can't be reached, and stays open", async () => {
    server.use(rulebookHandlers.update.unreachable);
    const { client, onDone } = renderForm();

    rename("other.pdf");

    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the backend");
    expect(onDone).not.toHaveBeenCalled();
    expect(
      client
        .getQueryData<RulebookRead[]>(gameRulebooksQuery(1).queryKey)
        ?.map((rulebook) => rulebook.filename),
    ).toEqual(["catan-almanac.pdf", "catan-rules.pdf"]);
  });

  it("changes only the renamed rulebook in a list", async () => {
    server.use(
      http.patch(url("/rulebooks/:rulebookId"), () =>
        HttpResponse.json<RulebookRead>({ ...CATAN_RULES, filename: "renamed.pdf" }),
      ),
    );
    const { client, onDone } = renderForm();

    rename("renamed.pdf");

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [almanac, renamed] = client.getQueryData<RulebookRead[]>(gameRulebooksQuery(1).queryKey)!;
    expect(almanac).toBe(rulebooks.find((rulebook) => rulebook.id === 2));
    expect(renamed).toEqual({ ...CATAN_RULES, filename: "renamed.pdf" });
  });
});
