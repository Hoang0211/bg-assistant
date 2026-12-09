import { useEffect, useRef, useState } from "react";

type Form = "rename" | "move" | null;

/** What `useRulebookEditing` gives: the form that's open, and what opens and closes it. */
export type RulebookEditing = ReturnType<typeof useRulebookEditing>;

/**
 * Which of a rulebook's forms is open, Rename's or Move's, shown in place of its actions. Once a
 * form closes, focus goes back to the button that opened it (`renameButton` or `moveButton`),
 * not to the page's start.
 */
export function useRulebookEditing() {
  const [form, setForm] = useState<Form>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef<Form>(null);
  useEffect(() => {
    if (wasOpen.current && !form) {
      (wasOpen.current === "rename" ? renameButton : moveButton).current?.focus();
    }
    wasOpen.current = form;
  }, [form]);

  return { form, open: setForm, close: () => setForm(null), renameButton, moveButton };
}
