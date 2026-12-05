/**
 * Presentation + clipboard action button for copying the active thread's invite link.
 *
 * Copies `${origin}/?jt=${inviteToken}` so friends opening the link auto-open the
 * Join modal with the token pre-filled. Mount keyed on `inviteToken` so switching
 * threads automatically resets feedback state without a synchronizing `useEffect`.
 */

import { Check, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { InviteToken } from "@/domain/thread";
import { buildShareUrl } from "./model";

const COPY_FEEDBACK_DURATION_MS = 2500;

type CopyStatus = "idle" | "copied" | "failed";

export interface ShareButtonProps {
  readonly inviteToken: InviteToken;
  /** Optional override for deterministic clipboard testing in Vitest browser tests. */
  readonly writeClipboard?: (text: string) => Promise<void>;
}

export function ShareButton({ inviteToken, writeClipboard }: ShareButtonProps) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const resetTimerRef = useRef<number | null>(null);

  // Clean up any pending feedback timeout on unmount so we never update unmounted state.
  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  async function handleShare() {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    const shareUrl = buildShareUrl(window.location.origin, inviteToken);
    const copy =
      writeClipboard ?? ((text: string) => navigator.clipboard.writeText(text));

    try {
      await copy(shareUrl);
      setStatus("copied");
      resetTimerRef.current = window.setTimeout(() => {
        setStatus("idle");
        resetTimerRef.current = null;
      }, COPY_FEEDBACK_DURATION_MS);
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="flex items-center gap-2">
      {status === "copied" && (
        <span
          role="status"
          aria-live="polite"
          className="hidden text-xs text-success sm:inline"
        >
          Link copied — share with your friend
        </span>
      )}

      {status === "failed" && (
        <span role="alert" className="text-xs text-destructive">
          Could not copy link
        </span>
      )}

      <Button type="button" variant="outline" size="sm" onClick={handleShare}>
        {status === "copied" ? (
          <Check className="size-3.5 text-success" />
        ) : (
          <Share2 className="size-3.5" />
        )}
        <span>{status === "copied" ? "Copied" : "Share"}</span>
      </Button>
    </div>
  );
}
