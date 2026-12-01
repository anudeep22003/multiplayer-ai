/**
 * Pure TypeScript startup event consumer for the Lobby feature (zero React, zero `useEffect`).
 *
 * Abstraction purpose:
 * - Registered once in `src/app/runtime.ts` so Lobby reacts to cross-feature events
 *   without mounting subscriptions inside React lifecycles.
 * - Declares a concrete Go-style subscriber interface (`LobbyEventSubscriber`) so
 *   `features/lobby/` never imports sibling feature folders while remaining strictly
 *   compatible with the central generic `EventBus<AppEvent>`.
 */

import type { QueryClient } from "@tanstack/react-query";
import type { Thread, UserId } from "@/domain/thread";
import { lobbyQueryKeys, upsertThreadInList } from "./api";

export type LobbySubscribedEvent = {
  readonly type: "thread.joined";
  readonly thread: Thread;
};

// Concrete `on` signature (instead of Pick<EventBus<...>>) allows TypeScript to
// instantiate `EventBus<AppEvent>.on` per event topic without generic variance conflicts.
export interface LobbyEventSubscriber {
  on(
    type: "thread.joined",
    handler: (event: LobbySubscribedEvent) => void,
  ): () => void;
}

export function registerLobbyEvents(
  eventBus: LobbyEventSubscriber,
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

  return () => {
    unsubscribeJoined();
  };
}
