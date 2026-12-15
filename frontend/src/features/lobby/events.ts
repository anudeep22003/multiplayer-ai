/**
 * Pure TypeScript startup event consumer for the Lobby feature (zero React, zero `useEffect`).
 *
 * Abstraction purpose:
 * - Registered once in `src/app/runtime.ts` so Lobby reacts to cross-feature events
 *   (`thread.joined`, `message.confirmed`) without mounting subscriptions inside React.
 * - Subscribes via `EventSubscriber<LobbySubscribedEvent>` so `features/lobby/`
 *   never imports sibling feature folders while remaining strictly type-checked
 *   against the central `EventBus<AppEvent>`.
 */

import type { QueryClient } from "@tanstack/react-query";
import type { Thread, ThreadId, UserId } from "@/domain/thread";
import type { EventSubscriber } from "@/lib/event-bus";
import {
  bumpThreadActivity,
  lobbyQueryKeys,
  renameThreadInList,
  upsertThreadInList,
} from "./api";

export type LobbyJoinedEvent = {
  readonly type: "thread.joined";
  readonly thread: Thread;
};

export type LobbyMessageConfirmedEvent = {
  readonly type: "message.confirmed";
  readonly threadId: ThreadId;
  readonly message: { readonly createdAt: string };
};

export type LobbyThreadUpdatedEvent = {
  readonly type: "thread.updated";
  readonly threadId: ThreadId;
  readonly title: string;
};

export type LobbySocketReconnectedEvent = {
  readonly type: "socket.reconnected";
  readonly threadId: ThreadId;
};

export type LobbySubscribedEvent =
  | LobbyJoinedEvent
  | LobbyMessageConfirmedEvent
  | LobbyThreadUpdatedEvent
  | LobbySocketReconnectedEvent;

export function registerLobbyEvents(
  eventBus: EventSubscriber<LobbySubscribedEvent>,
  queryClient: QueryClient,
  getUserId: () => UserId | null,
): () => void {
  const unsubscribeJoined = eventBus.on("thread.joined", ({ thread }) => {
    const userId = getUserId();
    if (!userId) {
      return;
    }

    queryClient.setQueryData<ReadonlyArray<Thread>>(
      lobbyQueryKeys.list(userId),
      (existing) => upsertThreadInList(existing, thread),
    );
  });

  const unsubscribeMessage = eventBus.on(
    "message.confirmed",
    ({ threadId, message }) => {
      const userId = getUserId();
      if (!userId) {
        return;
      }

      queryClient.setQueryData<ReadonlyArray<Thread>>(
        lobbyQueryKeys.list(userId),
        (existing) => bumpThreadActivity(existing, threadId, message.createdAt),
      );
    },
  );

  const unsubscribeThreadUpdated = eventBus.on(
    "thread.updated",
    ({ threadId, title }) => {
      const userId = getUserId();
      if (!userId) {
        return;
      }

      queryClient.setQueryData<ReadonlyArray<Thread>>(
        lobbyQueryKeys.list(userId),
        (existing) => renameThreadInList(existing, threadId, title),
      );
    },
  );

  const unsubscribeReconnected = eventBus.on("socket.reconnected", () => {
    const userId = getUserId();
    if (!userId) {
      return;
    }

    void queryClient.invalidateQueries({
      queryKey: lobbyQueryKeys.list(userId),
    });
  });

  return () => {
    unsubscribeJoined();
    unsubscribeMessage();
    unsubscribeThreadUpdated();
    unsubscribeReconnected();
  };
}
