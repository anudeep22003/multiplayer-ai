/**
 * App runtime composition root — creates the `QueryClient` and central `EventBus`,
 * and binds all cross-feature event consumers ONCE outside React (zero `useEffect`s).
 *
 * Both `main.tsx` (module singleton) and Vitest browser tests (per-test isolated
 * instances) construct the app through `createAppRuntime`.
 */

import { QueryClient, type QueryClientConfig } from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import type { UserId } from "@/domain/thread";
import { registerLobbyEvents } from "@/features/lobby/events";
import { registerRoomEvents } from "@/features/room/events";
import { createEventBus, type EventBus } from "@/lib/event-bus";
import type { AppEvent } from "./events";

export interface AppRuntime {
  readonly queryClient: QueryClient;
  readonly eventBus: EventBus<AppEvent>;
  dispose(): void;
}

function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  // Don't retry deterministic 4xx client errors (400/401/403/404/409); retry transient failures.
  if (
    error instanceof ApiError &&
    (error.code === "invalid_input" ||
      error.code === "unauthorized" ||
      error.code === "forbidden" ||
      error.code === "not_found" ||
      error.code === "conflict")
  ) {
    return false;
  }

  return failureCount < 3;
}

export function createAppRuntime(
  getUserId: () => UserId | null,
  queryClientConfig?: QueryClientConfig,
): AppRuntime {
  const queryClient = new QueryClient({
    ...queryClientConfig,
    defaultOptions: {
      ...queryClientConfig?.defaultOptions,
      queries: {
        retry: shouldRetryQuery,
        ...queryClientConfig?.defaultOptions?.queries,
      },
    },
  });
  const eventBus = createEventBus<AppEvent>();

  const unsubscribers = [
    registerLobbyEvents(eventBus, queryClient, getUserId),
    registerRoomEvents(eventBus, queryClient),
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
