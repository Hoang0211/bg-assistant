import type { Metadata } from "next";

export const metadata: Metadata = { title: "Chat" };

/** A new chat. Milestone 9 puts the chat input here. */
export default function NewChatPage() {
  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">Chat</h1>
      <p className="text-muted-foreground mt-2">
        Ask a rules question about a game in your library, or get a recommendation for game night.
        The chat is coming soon.
      </p>
    </>
  );
}
