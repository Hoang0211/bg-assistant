import type { Metadata } from "next";
import { NewChatView } from "@/features/chat/views/chat-view";

// The layout's title template skips a page in its own folder, so this one spells it out.
export const metadata: Metadata = { title: { absolute: "Chat · Board Game Assistant" } };

/** A new chat. */
export default function NewChatPage() {
  return <NewChatView />;
}
