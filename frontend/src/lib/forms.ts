import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { saveErrors } from "@/api/errors";

/**
 * Show a failed save on its form. The form validates before sending, so these are a backstop: each
 * field's message goes under the field, and the rest to `errors.root.save` above the form, where
 * a message for a field the form doesn't have is named after it.
 */
export function showSaveErrors<Values extends FieldValues>(
  form: UseFormReturn<Values>,
  error: unknown,
) {
  const { fields, form: messages } = saveErrors(error);
  const values = form.getValues();
  const forTheForm = [...messages];
  for (const [field, message] of Object.entries(fields)) {
    if (field in values) {
      form.setError(field as Path<Values>, { type: "save", message });
    } else {
      forTheForm.push(`${field}: ${message}`);
    }
  }
  if (forTheForm.length > 0) {
    form.setError("root.save", { type: "save", message: forTheForm.join(" ") });
  }
}
