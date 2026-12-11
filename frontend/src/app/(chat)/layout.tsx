import { ChatSidebar } from "@/features/chat/components/chat-sidebar";

/** The chat pages: the list of chats beside the chat, kept on screen as chats are opened. */
export default function ChatLayout({ children }: LayoutProps<"/">) {
  return (
    // Spaced from the sidebar's border as the page's own content is from the column's borders.
    <div className="flex h-full flex-col gap-4 md:flex-row md:gap-8">
      <ChatSidebar />
      <div className="min-h-0 min-w-0 flex-1">{children}</div>
    </div>
  );
}
