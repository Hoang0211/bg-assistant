import type { Metadata } from "next";
import { ChatView } from "@/features/chat/views/chat-view";
import { idOrNotFound } from "@/lib/route-id";

// The chat's title isn't known on the server: the page's data loads in the browser.
export const metadata: Metadata = { title: "Chat" };

/** A saved chat. An id that can't be a chat's shows the not-found page. */
export default async function ChatPage({ params }: PageProps<"/chat/[id]">) {
  const { id } = await params;
  const conversationId = idOrNotFound(id);
  // Keyed by the chat, so opening another one starts with none of this one's state.
  return <ChatView key={conversationId} conversationId={conversationId} />;
}
