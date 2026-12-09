import { act, renderHook } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import { showSaveErrors } from "@/lib/forms";

function renderForm() {
  return renderHook(() => {
    const form = useForm({ defaultValues: { name: "", min_players: 1 } });
    // A form reads its errors while rendering, which is what makes it render again when they change.
    return { form, errors: form.formState.errors };
  }).result;
}

describe("showSaveErrors", () => {
  it("puts a field's message under the field, and nothing above the form", () => {
    const result = renderForm();
    const error = new ApiError(422, {
      detail: [{ loc: ["body", "name"], msg: "String should have at least 1 character" }],
    });

    act(() => showSaveErrors(result.current.form, error));

    expect(result.current.errors.name?.message).toBe("String should have at least 1 character");
    expect(result.current.errors.root).toBeUndefined();
  });

  it("puts a message for a field the form doesn't have above the form, named after it", () => {
    const result = renderForm();
    const error = new ApiError(422, {
      detail: [
        { loc: ["body", "publisher"], msg: "String should have at most 200 characters" },
        { loc: [], msg: "Value error, max_players must be at least min_players" },
      ],
    });

    act(() => showSaveErrors(result.current.form, error));

    expect(result.current.errors.root?.save?.message).toBe(
      "max_players must be at least min_players " +
        "publisher: String should have at most 200 characters",
    );
  });

  it("puts a rule violation's message above the form", () => {
    const result = renderForm();
    const error = new ApiError(422, { detail: "the base game is itself an expansion" });

    act(() => showSaveErrors(result.current.form, error));

    expect(result.current.errors.root?.save?.message).toBe("the base game is itself an expansion");
  });
});
