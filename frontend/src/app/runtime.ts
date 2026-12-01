/**
 * App runtime composition root — creates the `QueryClient` and central `EventBus`,
 * and binds all cross-feature event consumers ONCE outside React (zero `useEffect`s).
 *
 * Both `main.tsx` (module singleton) and Vitest browser tests (per-test isolated
 * instances) construct the app through `createAppRuntime`.
 */

import { QueryClient, type QueryClientConfig } from "@tanstack/react-query";
import type { UserId } from "@/domain/thread";
import { registerLobbyEvents } from "@/features/lobby/events";
import { createEventBus, type EventBus } from "@/lib/event-bus";
import type { AppEvent } from "./events";

export interface AppRuntime {
  readonly queryClient: QueryClient;
  readonly eventBus: EventBus<AppEvent>;
  dispose(): void;
}

export function createAppRuntime(
  getUserId: () => UserId | null,
  queryClientConfig?: QueryClientConfig,
): AppRuntime {
  const queryClient = new QueryClient(queryClientConfig);
  const eventBus = createEventBus<AppEvent>();

  const unsubscribers = [
    registerLobbyEvents(eventBus, queryClient, getUserId),
    eventBus.on("session.signed_out", () => {
      queryClient.clear();
    }),
  ];

  return {
    queryClient,
    eventBus,
    dispose() {
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
      queryClient.clear();
    },
  };
}
