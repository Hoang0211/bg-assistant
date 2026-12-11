import { ChatSidebar } from "@/features/chat/components/chat-sidebar";
import { AnnounceProvider } from "@/features/chat/hooks/use-announce";

/**
 * The chat pages: the list of chats beside the chat, kept on screen as chats are opened, and the
 * line screen readers are told about replies in.
 */
export default function ChatLayout({ children }: LayoutProps<"/">) {
  return (
    <AnnounceProvider>
      {/* Spaced from the sidebar's border as the page's own content is from the column's borders. */}
      <div className="flex h-full flex-col gap-4 md:flex-row md:gap-8">
        <ChatSidebar />
        <div className="min-h-0 min-w-0 flex-1">{children}</div>
      </div>
    </AnnounceProvider>
  );
}
