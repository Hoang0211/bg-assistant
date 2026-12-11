"use client";

import { useQuery } from "@tanstack/react-query";
import { Menu, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ErrorAlert } from "@/components/error-alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { conversationsQuery } from "@/features/chat/api/queries";
import { ConversationItem } from "@/features/chat/components/conversation-item";
import { cn } from "@/lib/utils";

/** New chat, as a button; `onOpen` runs when it's followed. */
function NewChatLink({ className, onOpen }: { className?: string; onOpen?: () => void }) {
  return (
    <Link href="/" className={buttonVariants({ variant: "outline", className })} onClick={onOpen}>
      <Plus aria-hidden="true" />
      New chat
    </Link>
  );
}

/**
 * New chat, then the chats, the most recently used first, each with Rename and Delete; the open
 * one is marked. `onOpen` runs when a chat or New chat is followed.
 */
function ChatNav({ className, onOpen = () => {} }: { className?: string; onOpen?: () => void }) {
  const pathname = usePathname();
  const conversations = useQuery(conversationsQuery());

  let content;
  if (conversations.isPending) {
    content = (
      <div role="status" aria-label="Loading your chats" className="space-y-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  } else if (conversations.isLoadingError) {
    content = (
      <ErrorAlert
        title="Couldn't load your chats"
        error={conversations.error}
        onRetry={() => void conversations.refetch()}
      />
    );
  } else if (conversations.data.length === 0) {
    content = <p className="text-muted-foreground px-3 text-sm">No chats yet.</p>;
  } else {
    content = (
      <ul className="space-y-1">
        {conversations.data.map((conversation) => (
          <ConversationItem
            key={conversation.id}
            conversation={conversation}
            current={pathname === `/chat/${conversation.id}`}
            onOpen={onOpen}
          />
        ))}
      </ul>
    );
  }

  return (
    <nav aria-label="Chats" className={cn("flex min-h-0 flex-col gap-3", className)}>
      <NewChatLink onOpen={onOpen} />
      <div className="min-h-0 overflow-y-auto">{content}</div>
    </nav>
  );
}

/**
 * The chats beside the one open. On narrow screens they're in a panel instead, opened by a Chats
 * button and sliding in from the left over the whole screen; it closes when a chat or New chat is
 * opened from it.
 */
export function ChatSidebar() {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* Out to the column's edges, as the messages are, so its line spans the column. */}
      <div className="-mx-4 flex gap-2 border-b px-4 pb-4 sm:-mx-8 sm:px-8 md:hidden">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger render={<Button variant="outline" />}>
            <Menu aria-hidden="true" />
            Chats
          </SheetTrigger>
          <SheetContent
            side="left"
            className="data-[side=left]:w-full data-[side=left]:sm:max-w-none"
          >
            <SheetHeader>
              <SheetTitle>Chats</SheetTitle>
            </SheetHeader>
            <ChatNav className="flex-1 px-4 pb-4" onOpen={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
        <NewChatLink />
      </div>
      {/* Its line runs from the header to the window's bottom: past the page's top and bottom
          padding (main's py-8). */}
      <ChatNav className="after:bg-border relative hidden w-68 shrink-0 pr-8 after:absolute after:-inset-y-8 after:right-0 after:w-px md:flex" />
    </>
  );
}
