/**
 * Presentation layer — message composer form for the active thread.
 *
 * Traps draft input locally and clears it ONLY when `onSend` resolves `true` so
 * user input is never lost on network/server errors. Supports Enter to send and
 * Shift+Enter for multiline input.
 */

import { Send } from "lucide-react";
import { type KeyboardEvent, type SubmitEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import type { SendMessageState } from "../contracts";

export interface MessageComposerProps {
  readonly sendState: SendMessageState;
  readonly canSend: boolean;
  readonly onSend: (content: string) => Promise<boolean>;
  readonly onEdit: () => void;
}

export function MessageComposer({
  sendState,
  canSend,
  onSend,
  onEdit,
}: MessageComposerProps) {
  const [draft, setDraft] = useState("");
  const isSending = sendState.status === "sending";
  const canSubmit = canSend && draft.trim().length > 0;

  async function submitDraft() {
    if (!canSubmit) {
      return;
    }

    const sent = await onSend(draft);
    if (sent) {
      setDraft("");
    }
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitDraft();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Send on bare Enter; ignore Shift+Enter (newline) and active IME composition.
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void submitDraft();
    }
  }

  return (
    <div className="border-t bg-card p-3 md:p-4">
      <form
        aria-label="Send message"
        className="mx-auto max-w-3xl space-y-2"
        onSubmit={handleSubmit}
      >
        <div className="flex items-end gap-2">
          <label htmlFor="message-composer-input" className="sr-only">
            Message
          </label>
          <textarea
            id="message-composer-input"
            name="content"
            rows={2}
            placeholder="Write a message… (Enter to send, Shift+Enter for newline)"
            disabled={!canSend}
            value={draft}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
              setDraft(event.target.value);
              onEdit();
            }}
            className="min-h-10 max-h-40 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
          />

          <Button type="submit" disabled={!canSubmit}>
            <Send className="size-4" />
            <span>{isSending ? "Sending…" : "Send"}</span>
          </Button>
        </div>

        {sendState.status === "failed" && (
          <p role="alert" className="text-xs text-destructive">
            {sendState.message}
          </p>
        )}
      </form>
    </div>
  );
}
