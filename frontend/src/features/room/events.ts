/**
 * Pure TypeScript startup event consumer for the Thread Room feature (zero React, zero `useEffect`).
 *
 * Merges confirmed messages from either REST (`201`) or WebSockets (Slice 4) into
 * the thread's TanStack Query cache idempotently by `message.id`.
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

  return () => {
    unsubscribeMessage();
  };
}
