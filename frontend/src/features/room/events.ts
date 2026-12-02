/**
 * Pure TypeScript startup event consumer for the Thread Room feature (zero React, zero `useEffect`).
 *
 * - `message.confirmed`: merges confirmed messages from REST (`201`) or WebSockets
 *   into the thread's TanStack Query cache idempotently by `message.id`.
 * - `socket.reconnected`: invalidates the thread's messages query so any messages
 *   missed while disconnected are silently resynced from Postgres.
 */

import type { QueryClient } from "@tanstack/react-query";
import type { EventSubscriber } from "@/lib/event-bus";
import { mergeMessageInList, roomQueryKeys } from "./api";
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
    unsubscribeReconnected();
  };
}
