/**
 * Presentation layer — centered Ask AI trigger bar above the message composer.
 */

import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TriggerAIState } from "../contracts";

export interface AskAIBarProps {
  readonly triggerAIState: TriggerAIState;
  readonly canTriggerAI: boolean;
  readonly isAIGenerating: boolean;
  readonly isEmpty: boolean;
  readonly onTriggerAI: () => Promise<void>;
}

export function AskAIBar({
  triggerAIState,
  canTriggerAI,
  isAIGenerating,
  isEmpty,
  onTriggerAI,
}: AskAIBarProps) {
  const showFollowUpHint =
    !canTriggerAI &&
    !isAIGenerating &&
    !isEmpty &&
    triggerAIState.status !== "failed";

  return (
    <div className="border-t bg-card/50 px-3 py-2">
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canTriggerAI}
          onClick={() => void onTriggerAI()}
        >
          <Sparkles className="size-3.5" />
          <span>{isAIGenerating ? "AI is responding…" : "Ask AI"}</span>
        </Button>

        {triggerAIState.status === "failed" && (
          <p role="alert" className="text-center text-xs text-destructive">
            {triggerAIState.message}
          </p>
        )}

        {showFollowUpHint && (
          <p className="text-center text-xs text-muted-foreground">
            Send a message to ask AI again.
          </p>
        )}
      </div>
    </div>
  );
}
