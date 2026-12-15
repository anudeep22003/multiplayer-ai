/**
 * Route-scoped WebSocket lifecycle hook for the active Thread Room.
 *
 * Abstraction purpose:
 * - Bridges the pure TypeScript `ThreadSocketGateway` (`socket.ts`) into React
 *   lifecycle (`useEffect`) and the central `EventBus<AppEvent>`.
 * - Only opens a socket when `enabled` is true (after REST `GET /threads/:id/messages`
 *   succeeds), preventing wasted `$connect` Lambda calls on 403/400 visits.
 * - Translates incoming server frames into domain events (`message.confirmed`,
 *   `ai.stream.*`, `socket.reconnected`) so Room and Lobby caches react without
 *   coupling to sockets.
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
  readonly onStatusChange?: (status: SocketConnectionStatus) => void;
  readonly onAIStreamEvent?: () => void;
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
  onStatusChange,
  onAIStreamEvent,
}: UseThreadSocketParams): UseThreadSocketResult {
  const defaultEventBus = useAppEventBus();
  const activeEventBus = eventBus ?? defaultEventBus;

  const [socketStatus, setSocketStatus] =
    useState<SocketConnectionStatus>("disconnected");
  const subscriptionRef = useRef<ThreadSocketSubscription | null>(null);
  // Kept in refs so updating inline callbacks from callers never tears down and reconnects the socket.
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const onAIStreamEventRef = useRef(onAIStreamEvent);
  onAIStreamEventRef.current = onAIStreamEvent;

  // Synchronize external WebSocket subscription with the active verified thread and user session.
  useEffect(() => {
    if (!enabled || !userId) {
      subscriptionRef.current = null;
      onStatusChangeRef.current?.("disconnected");
      return;
    }

    let active = true;

    const subscription = gateway.connect(
      { threadId },
      {
        onStatusChange(status) {
          if (active) {
            setSocketStatus(status);
            onStatusChangeRef.current?.(status);
          }
        },
        onEvent(event) {
          if (!active) {
            return;
          }

          switch (event.type) {
            case "user_message_created":
              activeEventBus.emit({
                type: "message.confirmed",
                threadId: event.threadId,
                message: event.message,
                source: "ws",
              });
              break;
            case "ai_stream_started":
              activeEventBus.emit({
                type: "ai.stream.started",
                threadId: event.threadId,
                message: {
                  id: event.messageId,
                  threadId: event.threadId,
                  role: "assistant",
                  senderId: null,
                  senderUsername: null,
                  model: event.model,
                  status: "streaming",
                  seq: 0,
                  content: "",
                  createdAt: event.createdAt,
                },
                source: "ws",
              });
              onAIStreamEventRef.current?.();
              break;
            case "ai_stream_chunk":
              activeEventBus.emit({
                type: "ai.stream.chunk",
                threadId: event.threadId,
                messageId: event.messageId,
                delta: event.delta,
                seq: event.seq,
              });
              break;
            case "ai_stream_completed":
              activeEventBus.emit({
                type: "message.confirmed",
                threadId: event.threadId,
                message: event.message,
                source: "ws",
              });
              onAIStreamEventRef.current?.();
              break;
            case "ai_stream_failed":
              activeEventBus.emit({
                type: "ai.stream.failed",
                threadId: event.threadId,
                messageId: event.messageId,
                error: event.error,
              });
              onAIStreamEventRef.current?.();
              break;
            case "thread_updated":
              activeEventBus.emit({
                type: "thread.updated",
                threadId: event.threadId,
                title: event.title,
              });
              break;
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
      onStatusChangeRef.current?.("disconnected");
    };
  }, [activeEventBus, enabled, gateway, threadId, userId]);

  const reconnect = useCallback(() => {
    subscriptionRef.current?.reconnect();
  }, []);

  return {
    connectionStatus: enabled && userId ? socketStatus : "disconnected",
    reconnect,
  };
}
