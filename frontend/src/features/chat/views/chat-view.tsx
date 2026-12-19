"use client";

import { noop, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, unwrap } from "@/api/client";
import type { ChatScope, ConversationDetail } from "@/api/types";
import { ErrorAlert } from "@/components/error-alert";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { conversationQuery, conversationsQuery } from "@/features/chat/api/queries";
import { ChatMessage, UserMessage } from "@/features/chat/components/chat-message";
import { ChatQuestion } from "@/features/chat/components/chat-question";
import { LiveReply } from "@/features/chat/components/live-reply";
import { MessageForm } from "@/features/chat/components/message-form";
import { ScopeSelector } from "@/features/chat/components/scope-selector";
import { useAnnounce } from "@/features/chat/hooks/use-announce";
import { useFollowEnd } from "@/features/chat/hooks/use-follow-end";
import { useReplyStream } from "@/features/chat/hooks/use-reply-stream";
import { citableExcerpts } from "@/features/chat/utils/citations";
import type { Reply } from "@/features/chat/utils/reply";

/** A message on its way: its text, and how many saved messages were shown when it was sent. */
interface Sending {
  text: string;
  shown: number;
}

/** What the chat says under its messages about how the last reply ended. */
interface Ending {
  failure: string | null; // why it failed
  stopped: boolean; // the user stopped it, so it wasn't saved
}

const NO_ENDING: Ending = { failure: null, stopped: false };

function endingOf(reply: Reply): Ending {
  return {
    failure: reply.status === "failed" ? reply.error : null,
    stopped: reply.status === "stopped",
  };
}

/**
 * How each new chat's first reply ended, kept from when it ends until the chat's own page shows
 * it: that page opens once the reply ends, as a view of its own, so the new chat's view, which saw
 * it end, can't show it. It also tells that page it was opened from the new chat.
 */
const firstReplyEndings = new Map<number, Ending>();

/**
 * What screen readers are told when a reply is done, since its text, cards or question appear
 * without a word. A failed or stopped reply says so itself, in an alert or a status note.
 */
function doneAnnouncement(reply: Reply) {
  return reply.question
    ? `The assistant asked: ${reply.question.question}`
    : "The assistant replied.";
}

/**
 * Whether the device's main pointer is a mouse or a trackpad. On a touch screen, focusing the
 * message box after an option is tapped would open the keyboard over the reply.
 */
function hasFinePointer() {
  return window.matchMedia("(pointer: fine)").matches;
}

/**
 * A chat: its messages, the question it waits on, the game it's about and the box for the next
 * message. `detail` is null for a new chat, which is started when its first message is sent, with
 * the game chosen so far, then opened at its own URL once the reply ends. It fills the window: the
 * game stays at the top and the box at the bottom, and the messages scroll between them, following
 * a reply as it's written unless the user scrolls up.
 *
 * The game is chosen only before the first message (see `ScopeSelector`): after that, the
 * assistant changes it when the user names another. While a reply is written, Send is off: two
 * replies at once would each start from the same saved state, and the one saved last would drop
 * the other's messages; Stop takes its place. Once the reply ends, the chat is fetched again, so
 * its saved messages and game take the live reply's place; a failed reply leaves its error, and a
 * stopped one a note that it wasn't saved, since the backend's run stops before saving it. A new
 * chat's first reply leaves them on the chat's own page (see `firstReplyEndings`). A message whose
 * reply was never saved, such as one stopped before the page was opened again or left mid-reply,
 * says so otherwise. A reply that's done is announced to screen readers (see `useAnnounce`).
 *
 * Sending a message, with Send, Enter or an option, puts focus in the message box, so the next one
 * can be typed while the reply is written and Stop isn't pressed by accident; an option tapped on a
 * touch screen doesn't move focus (see `hasFinePointer`). The chat's page opened from a new chat
 * focuses its box too, since the one typed in is gone; a chat opened otherwise leaves focus where
 * it is.
 */
function Chat({ detail }: { detail: ConversationDetail | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { reply, stream, stop, clear } = useReplyStream();
  const announce = useAnnounce();
  const [sending, setSending] = useState<Sending | null>(null);
  const [ending, setEnding] = useState<Ending>(
    () => (detail && firstReplyEndings.get(detail.id)) ?? NO_ENDING,
  );
  const [newScope, setNewScope] = useState<ChatScope>({ game_id: null, expansion_ids: [] });
  const { ref: messagesArea, atEnd, scrollToEnd } = useFollowEnd<HTMLElement>();
  const messageBox = useRef<HTMLTextAreaElement>(null);
  const [openedFromNewChat] = useState(() => detail !== null && firstReplyEndings.has(detail.id));

  // Shown once: the ending handed over is dropped once this page has it.
  const savedId = detail?.id;
  useEffect(() => {
    if (savedId !== undefined) {
      firstReplyEndings.delete(savedId);
    }
  }, [savedId]);

  async function send(text: string, { focusBox = true } = {}) {
    if (focusBox) {
      messageBox.current?.focus();
    }
    setEnding(NO_ENDING);
    announce("");
    // A new chat is started with its first message, which titles it; a failure throws to the form.
    let conversationId = detail?.id;
    if (conversationId === undefined) {
      conversationId = (
        await unwrap(api.POST("/api/chat", { body: { message: text, ...newScope } }))
      ).id;
      // Listed at once, while its first reply is written.
      void queryClient.invalidateQueries({ queryKey: conversationsQuery().queryKey });
    }
    setSending({ text, shown: detail?.messages.length ?? 0 });
    const ended = await stream(conversationId, text);
    if (ended === null) {
      return; // the chat was left
    }
    if (ended.status === "done") {
      announce(doneAnnouncement(ended));
    }
    void queryClient.invalidateQueries({ queryKey: conversationsQuery().queryKey });
    if (detail === null) {
      // Loaded before going, so the chat's page opens with its messages.
      // A failure is left for the page, which loads it again and shows the error.
      await queryClient.query(conversationQuery(conversationId)).catch(noop);
      firstReplyEndings.set(conversationId, endingOf(ended));
      router.replace(`/chat/${conversationId}`);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: conversationQuery(conversationId).queryKey });
    setEnding(endingOf(ended));
    setSending(null);
    clear();
  }

  const busy = sending !== null;
  const scope = detail ?? newScope;
  const messages = detail?.messages.slice(0, sending?.shown) ?? [];
  const citable = citableExcerpts(messages);
  const question = detail?.question ?? null;
  // Its reply was stopped, failed or left behind; the chat says which, if it saw it end.
  const unanswered =
    !busy &&
    question === null &&
    !ending.failure &&
    !ending.stopped &&
    messages.at(-1)?.role === "user";

  return (
    <div data-fill-window className="flex h-full flex-col gap-6">
      {/* For screen readers, as every page has one; on screen the chat itself says what it is. */}
      <h1 className="sr-only">{detail?.title ?? "New chat"}</h1>
      <ScopeSelector
        scope={{ game_id: scope.game_id ?? null, expansion_ids: scope.expansion_ids }}
        locked={detail !== null || busy}
        onChange={setNewScope}
      />

      <div className="relative min-h-0 flex-1">
        {/* Out to the column's edges, so its scrollbar sits on the column's border. */}
        <section
          ref={messagesArea}
          aria-label="Messages"
          tabIndex={0}
          className="-mx-4 h-full space-y-6 overflow-y-auto px-4 sm:-mx-8 sm:px-8"
        >
          {detail === null && !busy && (
            <p className="text-muted-foreground">
              Ask a rules question about a game in your library, or get a recommendation for game
              night. Choose a game above, or the assistant asks which one when it needs to.
            </p>
          )}
          {messages.map((message, index) => (
            <ChatMessage key={index} message={message} citations={citable[index]} />
          ))}
          {unanswered && (
            <p className="text-muted-foreground text-sm">No reply was saved for this message.</p>
          )}
          {question &&
            (busy ? (
              // Being answered: the question stays, without its options.
              <p>{question.question}</p>
            ) : (
              <ChatQuestion
                question={question}
                disabled={false}
                onAnswer={(answer) => void send(answer, { focusBox: hasFinePointer() })}
              />
            ))}
          {sending && <UserMessage text={sending.text} />}
          {reply && <LiveReply reply={reply} earlierCitations={citable.at(-1) ?? []} />}
          {reply?.question && (
            <ChatQuestion question={reply.question} disabled onAnswer={() => undefined} />
          )}
          {ending.failure && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{ending.failure}</AlertDescription>
            </Alert>
          )}
          {ending.stopped && (
            <p role="status" className="text-muted-foreground text-sm">
              You stopped the reply, so it wasn&apos;t saved.
            </p>
          )}
        </section>
        {!atEnd && (
          <Button
            variant="outline"
            size="icon"
            aria-label="Scroll to the latest message"
            className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full shadow-sm"
            onClick={scrollToEnd}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
        )}
      </div>

      <MessageForm
        replying={busy}
        placeholder={question ? "Answer the question, or ask something else" : "Ask a question"}
        onSend={send}
        onStop={stop}
        boxRef={messageBox}
        autoFocus={openedFromNewChat}
      />
    </div>
  );
}

/** A new chat, started when its first message is sent. */
export function NewChatView() {
  return <Chat detail={null} />;
}

/** A saved chat's page, loaded by its id. */
export function ChatView({ conversationId }: { conversationId: number }) {
  const conversation = useQuery(conversationQuery(conversationId));

  if (conversation.isPending) {
    return (
      <div role="status" aria-label="Loading the chat" className="space-y-3">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (conversation.isLoadingError) {
    if (conversation.error instanceof ApiError && conversation.error.status === 404) {
      return (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <p className="font-medium">This chat doesn&apos;t exist</p>
          <p className="text-muted-foreground mt-1 text-sm">It may have been deleted.</p>
          <Link href="/" className={buttonVariants({ variant: "outline", className: "mt-4" })}>
            Start a new chat
          </Link>
        </div>
      );
    }
    return (
      <ErrorAlert
        title="Couldn't load this chat"
        error={conversation.error}
        onRetry={() => void conversation.refetch()}
      />
    );
  }
  return <Chat detail={conversation.data} />;
}
