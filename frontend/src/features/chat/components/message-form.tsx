"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { SendHorizontal, Square } from "lucide-react";
import { useId } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { showSaveErrors } from "@/lib/forms";

const schema = z.object({ text: z.string().trim().min(1, "Write a message first.") });

/**
 * The box for a message, sent with Send or Enter (Shift+Enter starts a new line). It empties as
 * the message is sent; if `onSend` throws, such as when the chat couldn't be started, the message
 * comes back with the error above it. While `replying`, Stop takes Send's place, and the box can
 * still be typed in.
 */
export function MessageForm({
  replying,
  placeholder,
  onSend,
  onStop,
}: {
  replying: boolean;
  placeholder: string;
  onSend: (text: string) => Promise<void>;
  onStop: () => void;
}) {
  const id = useId();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { text: "" } });
  const onSubmit = form.handleSubmit(async ({ text }) => {
    form.reset();
    try {
      await onSend(text);
    } catch (error) {
      form.setValue("text", text);
      showSaveErrors(form, error);
    }
  });
  const { errors } = form.formState;
  const message = errors.text?.message ?? errors.root?.save?.message;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-2">
      {message && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {message}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Textarea
          aria-label="Message"
          aria-invalid={errors.text ? true : undefined}
          aria-describedby={message ? `${id}-error` : undefined}
          placeholder={placeholder}
          rows={2}
          className="max-h-48 min-h-0 resize-none"
          {...form.register("text")}
          onKeyDown={(event) => {
            // Not while an input method is still composing a character, which Enter confirms.
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!replying) {
                void onSubmit();
              }
            }
          }}
        />
        {replying ? (
          <Button type="button" variant="outline" onClick={onStop}>
            <Square aria-hidden="true" />
            Stop
          </Button>
        ) : (
          <Button type="submit" disabled={form.formState.isSubmitting}>
            <SendHorizontal aria-hidden="true" />
            Send
          </Button>
        )}
      </div>
    </form>
  );
}
