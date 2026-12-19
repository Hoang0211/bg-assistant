"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { SendHorizontal, Square } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { showSaveErrors } from "@/lib/forms";

const schema = z.object({ text: z.string().trim().min(1, "Write a message first.") });

/**
 * The box for a message, sent with Send or Enter (Shift+Enter starts a new line). It empties as
 * the message is sent; if `onSend` throws, such as when the chat couldn't be started, the message
 * comes back with the error above it. Nothing more is sent until `onSend` is done. While
 * `replying`, Stop takes Send's place, and the box can still be typed in. `boxRef` is given the
 * box, for the chat to focus it, and `autoFocus` focuses it as the form appears.
 */
export function MessageForm({
  replying,
  placeholder,
  onSend,
  onStop,
  boxRef,
  autoFocus = false,
}: {
  replying: boolean;
  placeholder: string;
  onSend: (text: string) => Promise<void>;
  onStop: () => void;
  boxRef?: React.RefObject<HTMLTextAreaElement | null>;
  autoFocus?: boolean;
}) {
  const id = useId();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { text: "" } });
  // Until `onSend` is done, such as while a new chat is started, before it's `replying`. The form's
  // own isSubmitting can't say so: reset(), which empties the box as the message goes, clears it.
  const [sending, setSending] = useState(false);
  const onSubmit = form.handleSubmit(async ({ text }) => {
    form.reset();
    setSending(true);
    try {
      await onSend(text);
    } catch (error) {
      form.setValue("text", text);
      showSaveErrors(form, error);
    } finally {
      setSending(false);
    }
  });
  const busy = form.formState.isSubmitting || sending;
  const { errors } = form.formState;
  const message = errors.text?.message ?? errors.root?.save?.message;
  const { ref: registerBox, ...textField } = form.register("text");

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
          autoFocus={autoFocus}
          {...textField}
          ref={(box) => {
            registerBox(box);
            if (boxRef) {
              boxRef.current = box;
            }
          }}
          onKeyDown={(event) => {
            // Not while an input method is still composing a character, which Enter confirms.
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!replying && !busy) {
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
          <Button type="submit" disabled={busy}>
            <SendHorizontal aria-hidden="true" />
            Send
          </Button>
        )}
      </div>
    </form>
  );
}
