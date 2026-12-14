/**
 * Presentation layer — single message bubble row in a thread room feed.
 *
 * Renders sender metadata (user vs AI sparkle/model badge + local timestamp),
 * message content, active streaming indicator, and failed AI notice.
 */

import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MessageViewModel } from "../contracts";

export interface MessageItemProps {
  readonly message: MessageViewModel;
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

export function MessageItem({ message }: MessageItemProps) {
  const timeLabel = formatTimestamp(message.createdAt);

  return (
    <li
      className={cn(
        "flex flex-col gap-1",
        message.isOwnMessage ? "items-end" : "items-start",
      )}
    >
      <div className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
        {message.isAssistant && (
          <Sparkles className="size-3 text-primary" aria-hidden="true" />
        )}
        <span className="font-medium text-foreground/80">
          {message.senderLabel}
        </span>
        {message.isAssistant && message.model && (
          <span className="text-[11px] text-muted-foreground/80">
            ({message.model})
          </span>
        )}
        {timeLabel && <time dateTime={message.createdAt}>{timeLabel}</time>}
      </div>

      <div
        className={cn(
          "max-w-[80%] rounded-xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words",
          message.isOwnMessage
            ? "bg-primary text-primary-foreground"
            : message.isAssistant
              ? "border border-primary/20 bg-primary/5 text-foreground"
              : "bg-muted text-foreground",
        )}
      >
        {message.status === "streaming" && message.content === "" ? (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground italic">
            <span
              className="size-1.5 animate-pulse rounded-full bg-primary"
              aria-hidden="true"
            />
            Thinking…
          </span>
        ) : (
          <>
            <span>{message.content}</span>
            {message.status === "streaming" && (
              <span
                role="status"
                aria-label="AI is streaming"
                className="ml-1 inline-block size-2 animate-pulse rounded-full bg-primary align-middle"
              />
            )}
          </>
        )}

        {message.status === "failed" && (
          <p role="alert" className="mt-1.5 text-xs text-destructive">
            AI response failed. Try Ask AI again.
          </p>
        )}
      </div>
    </li>
  );
}
