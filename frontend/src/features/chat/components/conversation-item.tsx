"use client";

import { Pencil } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import type { ConversationRead } from "@/api/types";
import { Button } from "@/components/ui/button";
import { DeleteConversationDialog } from "@/features/chat/components/delete-conversation-dialog";
import { RenameConversationForm } from "@/features/chat/components/rename-conversation-form";
import { cn } from "@/lib/utils";

/**
 * One chat in the chat list: its title, linking to it and marked when it's the chat open, with
 * Rename, which edits the title in its place, and Delete. `onOpen` runs when its link is followed.
 * Once the rename closes, saved or cancelled, focus goes back to Rename, not to the page's start.
 */
export function ConversationItem({
  conversation,
  current,
  onOpen,
}: {
  conversation: ConversationRead;
  current: boolean;
  onOpen: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const wasRenaming = useRef(false);
  // A layout effect, in the same step that removes the form's input: on narrow screens the chats
  // are in a panel that takes focus for itself if it finds it lost, checking just after that step.
  // A plain effect can run after the check, and the panel would keep focus.
  useLayoutEffect(() => {
    if (wasRenaming.current && !renaming) {
      renameButton.current?.focus();
    }
    wasRenaming.current = renaming;
  }, [renaming]);

  if (renaming) {
    return (
      <li className="py-1">
        <RenameConversationForm conversation={conversation} onDone={() => setRenaming(false)} />
      </li>
    );
  }
  return (
    <li
      className={cn(
        "flex items-center rounded-lg pr-1",
        current ? "bg-secondary text-secondary-foreground" : "hover:bg-muted",
      )}
    >
      <Link
        href={`/chat/${conversation.id}`}
        aria-current={current ? "page" : undefined}
        // The whole title on hover, since a long one is cut short.
        title={conversation.title}
        className="focus-visible:ring-ring/50 min-w-0 flex-1 truncate rounded-lg px-3 py-2 text-sm outline-none focus-visible:ring-3"
        onClick={onOpen}
      >
        {conversation.title}
      </Link>
      <Button
        ref={renameButton}
        variant="ghost"
        size="icon-sm"
        aria-label={`Rename ${conversation.title}`}
        onClick={() => setRenaming(true)}
      >
        <Pencil aria-hidden="true" />
      </Button>
      <DeleteConversationDialog conversation={conversation} current={current} />
    </li>
  );
}
