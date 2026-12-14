/**
 * Pure TypeScript startup event consumer for the Thread Room feature (zero React, zero `useEffect`).
 *
 * - `message.confirmed`: merges confirmed messages (user REST/WS or `ai_stream_completed`)
 *   into the thread's TanStack Query cache idempotently by `message.id`.
 * - `ai.stream.started`: upserts a pending `'streaming'` assistant row without regressing
 *   already-received chunks or terminal state.
 * - `ai.stream.chunk`: appends chunk deltas strictly when `seq === current.seq + 1`.
 * - `ai.stream.failed`: marks an active `'streaming'` row as `'failed'`.
 * - `socket.reconnected`: invalidates the thread's messages query so any messages
 *   missed while disconnected are silently resynced from Postgres.
 */

import type { QueryClient } from "@tanstack/react-query";
import type { EventSubscriber } from "@/lib/event-bus";
import { roomQueryKeys } from "./api";
import {
  applyStreamChunk,
  markStreamFailed,
  mergeMessageInList,
  upsertStreamingMessage,
} from "./cache";
import type { Message, RoomEvent } from "./contracts";

export function registerRoomEvents(
  eventBus: EventSubscriber<RoomEvent>,
  queryClient: QueryClient,
): () => void {
  const unsubscribeMessage = eventBus.on(
    "message.confirmed",
    ({ threadId, message }) => {
      queryClient.setQueryData<ReadonlyArray<Message>>(
        roomQueryKeys.messages(threadId),
        (existing) => mergeMessageInList(existing, message),
      );
    },
  );

  const unsubscribeStreamStarted = eventBus.on(
    "ai.stream.started",
    ({ threadId, message }) => {
      queryClient.setQueryData<ReadonlyArray<Message>>(
        roomQueryKeys.messages(threadId),
        (existing) => upsertStreamingMessage(existing, message),
      );
    },
  );

  const unsubscribeStreamChunk = eventBus.on(
    "ai.stream.chunk",
    ({ threadId, messageId, delta, seq }) => {
      queryClient.setQueryData<ReadonlyArray<Message>>(
        roomQueryKeys.messages(threadId),
        (existing) =>
          applyStreamChunk(existing, { threadId, messageId, delta, seq }),
      );
    },
  );

  const unsubscribeStreamFailed = eventBus.on(
    "ai.stream.failed",
    ({ threadId, messageId }) => {
      queryClient.setQueryData<ReadonlyArray<Message>>(
        roomQueryKeys.messages(threadId),
        (existing) => markStreamFailed(existing, messageId),
      );
    },
  );

  const unsubscribeReconnected = eventBus.on(
    "socket.reconnected",
    ({ threadId }) => {
      void queryClient.invalidateQueries({
        queryKey: roomQueryKeys.messages(threadId),
      });
    },
  );

  return () => {
    unsubscribeMessage();
    unsubscribeStreamStarted();
    unsubscribeStreamChunk();
    unsubscribeStreamFailed();
    unsubscribeReconnected();
  };
}
