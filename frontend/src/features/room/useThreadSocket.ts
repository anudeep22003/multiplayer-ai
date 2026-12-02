/**
 * Route-scoped WebSocket lifecycle hook for the active Thread Room.
 *
 * Abstraction purpose:
 * - Bridges the pure TypeScript `ThreadSocketGateway` (`socket.ts`) into React
 *   lifecycle (`useEffect`) and the central `EventBus<AppEvent>`.
 * - Only opens a socket when `enabled` is true (after REST `GET /threads/:id/messages`
 *   succeeds), preventing wasted `$connect` Lambda calls on 403/400 visits.
 * - Translates incoming server frames into domain events (`message.confirmed`,
 *   `socket.reconnected`) so Room and Lobby caches react without coupling to sockets.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppEventBus } from "@/app/AppRuntimeContext";
import type { ThreadId, UserId } from "@/domain/thread";
import type {
  RoomEvent,
  SocketConnectionStatus,
  ThreadSocketGateway,
  ThreadSocketSubscription,
} from "./contracts";
import { threadSocketGateway } from "./socket";

export interface UseThreadSocketParams {
  readonly threadId: ThreadId;
  readonly userId: UserId;
  readonly enabled: boolean;
  readonly gateway?: ThreadSocketGateway;
  readonly eventBus?: { emit(event: RoomEvent): void };
}

export interface UseThreadSocketResult {
  readonly connectionStatus: SocketConnectionStatus;
  readonly reconnect: () => void;
}

export function useThreadSocket({
  threadId,
  userId,
  enabled,
  gateway = threadSocketGateway,
  eventBus,
}: UseThreadSocketParams): UseThreadSocketResult {
  const defaultEventBus = useAppEventBus();
  const activeEventBus = eventBus ?? defaultEventBus;

  const [socketStatus, setSocketStatus] =
    useState<SocketConnectionStatus>("disconnected");
  const subscriptionRef = useRef<ThreadSocketSubscription | null>(null);

  // Synchronize external WebSocket subscription with the active verified thread.
  useEffect(() => {
    if (!enabled) {
      subscriptionRef.current = null;
      return;
    }

    let active = true;

    const subscription = gateway.connect(
      { threadId, userId },
      {
        onStatusChange(status) {
          if (active) {
            setSocketStatus(status);
          }
        },
        onEvent(event) {
          if (!active) {
            return;
          }

          if (event.type === "user_message_created") {
            activeEventBus.emit({
              type: "message.confirmed",
              threadId: event.threadId,
              message: event.message,
              source: "ws",
            });
          }
        },
        onReconnected() {
          if (active) {
            activeEventBus.emit({
              type: "socket.reconnected",
              threadId,
            });
          }
        },
      },
    );

    subscriptionRef.current = subscription;

    return () => {
      active = false;
      subscriptionRef.current = null;
      subscription.close();
    };
  }, [activeEventBus, enabled, gateway, threadId, userId]);

  const reconnect = useCallback(() => {
    subscriptionRef.current?.reconnect();
  }, []);

  return {
    connectionStatus: enabled ? socketStatus : "disconnected",
    reconnect,
  };
}
