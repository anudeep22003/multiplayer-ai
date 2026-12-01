/**
 * Presentation layer — chronological message feed for a thread room.
 *
 * Handles every `RoomFeedState` explicitly with early returns and performs one
 * DOM-sync `useEffect` to scroll to the latest message when the feed grows.
 */

import { Lock, RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MessageViewModel, RoomFeedState } from "./contracts";

export interface MessageListProps {
  readonly messages: ReadonlyArray<MessageViewModel>;
  readonly feedState: RoomFeedState;
  readonly isEmpty: boolean;
  readonly onRetry: () => void;
  readonly onOpenJoin: () => void;
}

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return timeFormatter.format(date);
}

export function MessageList({
  messages,
  feedState,
  isEmpty,
  onRetry,
  onOpenJoin,
}: MessageListProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const messageCount = messages.length;

  // Synchronize viewport scroll position with DOM when new messages arrive.
  useEffect(() => {
    if (messageCount === 0) {
      return;
    }

    endRef.current?.scrollIntoView?.({ behavior: "auto" });
  }, [messageCount]);

  if (feedState.status === "loading") {
    return (
      <div
        role="status"
        aria-busy="true"
        className="flex flex-1 flex-col gap-3 p-4 md:p-6"
      >
        <p className="text-xs text-muted-foreground">Loading messages…</p>
        <div className="h-12 w-2/3 animate-pulse rounded-lg bg-muted" />
        <div className="h-12 w-1/2 self-end animate-pulse rounded-lg bg-muted" />
        <div className="h-12 w-3/5 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }

  if (feedState.status === "forbidden") {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <div className="max-w-sm space-y-3">
          <Lock className="mx-auto size-8 text-muted-foreground" />
          <p role="alert" className="text-sm font-medium">
            {feedState.message}
          </p>
          <p className="text-xs text-muted-foreground">
            Ask a participant for an invite token to join this thread.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenJoin}
          >
            Join with an invite token
          </Button>
        </div>
      </div>
    );
  }

  if (feedState.status === "invalid") {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <p role="alert" className="text-sm text-destructive">
          {feedState.message}
        </p>
      </div>
    );
  }

  if (feedState.status === "error") {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <div className="max-w-sm space-y-3">
          <p role="alert" className="text-sm text-destructive">
            {feedState.message}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw className="size-3.5" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (isEmpty) {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <p className="text-sm text-muted-foreground">
          No messages yet. Say hello to start the conversation.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <ol
        aria-label="Thread messages"
        className="mx-auto flex max-w-3xl flex-col gap-3"
      >
        {messages.map((message) => {
          const timeLabel = formatTimestamp(message.createdAt);

          return (
            <li
              key={message.id}
              className={cn(
                "flex flex-col gap-1",
                message.isOwnMessage ? "items-end" : "items-start",
              )}
            >
              <div className="flex items-baseline gap-2 px-1 text-xs text-muted-foreground">
                <span className="font-medium text-foreground/80">
                  {message.senderUsername}
                </span>
                {timeLabel && (
                  <time dateTime={message.createdAt}>{timeLabel}</time>
                )}
              </div>

              <div
                className={cn(
                  "max-w-[80%] rounded-xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words",
                  message.isOwnMessage
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-foreground",
                )}
              >
                {message.content}
              </div>
            </li>
          );
        })}
      </ol>
      <div ref={endRef} />
    </div>
  );
}
