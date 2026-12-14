/**
 * Presentation layer — compact live WebSocket status bar rendered inside `RoomPage`.
 *
 * Displays explicit connection states derived from `SocketConnectionStatus` and
 * exposes a manual `Reconnect` trigger only when automatic backoff is exhausted.
 */

import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SocketConnectionStatus } from "../contracts";

export interface ConnectionStatusProps {
  readonly status: SocketConnectionStatus;
  readonly canReconnect: boolean;
  readonly onReconnect: () => void;
}

const STATUS_META: Record<
  SocketConnectionStatus,
  { readonly label: string; readonly dotClass: string }
> = {
  connected: {
    label: "Live",
    dotClass: "bg-success",
  },
  connecting: {
    label: "Connecting…",
    dotClass: "bg-muted-foreground animate-pulse",
  },
  reconnecting: {
    label: "Reconnecting…",
    dotClass: "bg-muted-foreground animate-pulse",
  },
  disconnected: {
    label: "Offline — live updates paused",
    dotClass: "bg-destructive",
  },
  disabled: {
    label: "Live updates disabled",
    dotClass: "bg-muted-foreground/50",
  },
};

export function ConnectionStatus({
  status,
  canReconnect,
  onReconnect,
}: ConnectionStatusProps) {
  const meta = STATUS_META[status];

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-8 shrink-0 items-center justify-between border-b bg-muted/30 px-4 text-xs text-muted-foreground"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={cn("size-2 rounded-full", meta.dotClass)}
        />
        <span>{meta.label}</span>
      </div>

      {canReconnect && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={onReconnect}
        >
          <RefreshCw className="size-3" />
          <span>Reconnect</span>
        </Button>
      )}
    </div>
  );
}
