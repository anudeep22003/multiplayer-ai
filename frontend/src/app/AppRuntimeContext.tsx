/**
 * Thin Dependency Injection context for the central `EventBus`.
 *
 * Per `frontend/AGENTS.md` §3: React Context is used strictly for DI wiring at the
 * app root (NOT as a reactive state store) so features and tests share the same bus.
 */

import { createContext, type ReactNode, useContext } from "react";
import type { EventBus } from "@/lib/event-bus";
import type { AppEvent } from "./events";

const AppEventBusContext = createContext<EventBus<AppEvent> | null>(null);

export interface AppRuntimeProviderProps {
  readonly eventBus: EventBus<AppEvent>;
  readonly children: ReactNode;
}

export function AppRuntimeProvider({
  eventBus,
  children,
}: AppRuntimeProviderProps) {
  return (
    <AppEventBusContext.Provider value={eventBus}>
      {children}
    </AppEventBusContext.Provider>
  );
}

export function useAppEventBus(): EventBus<AppEvent> {
  const eventBus = useContext(AppEventBusContext);
  if (!eventBus) {
    throw new Error(
      "useAppEventBus must be used within an AppRuntimeProvider.",
    );
  }

  return eventBus;
}
