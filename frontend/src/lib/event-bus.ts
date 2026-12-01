/**
 * Generic typed in-memory event bus (domain-free, zero React imports).
 *
 * Abstraction purpose:
 * - Decouples cross-feature event producers (Join, Room, WebSockets) from
 *   consumers (Lobby sidebar cache sync, Room message cache) without sibling imports.
 * - Stateless synchronous pub/sub (not a queue): `emit` immediately invokes every
 *   listener registered for `event.type`; `on` returns an unsubscribe function.
 */

export type DomainEvent = { readonly type: string };

type EventHandler<TEvent> = (event: TEvent) => void;

// Converts a union `A | B` into an intersection `A & B` via contravariant inference.
type UnionToIntersection<TUnion> = (
  TUnion extends unknown
    ? (arg: TUnion) => void
    : never
) extends (arg: infer TIntersection) => void
  ? TIntersection
  : never;

/**
 * Narrow producer interface: `EventBus<AppEvent>` is assignable to `EventEmitter<SubEvent>`
 * because `emit` is contravariant in its event argument.
 */
export interface EventEmitter<TEvent extends DomainEvent> {
  emit(event: TEvent): void;
}

/**
 * Narrow consumer interface: distributes a union of events into an intersection of
 * per-topic `on(type, handler)` overloads so `EventBus<AppEvent>` is assignable to any
 * feature's smaller `EventSubscriber<FeatureEvent>` without importing sibling features.
 */
export type EventSubscriber<TEvent extends DomainEvent> = UnionToIntersection<
  TEvent extends DomainEvent
    ? {
        readonly on: (
          type: TEvent["type"],
          handler: EventHandler<TEvent>,
        ) => () => void;
      }
    : never
>;

export type EventBus<TEvent extends DomainEvent> = EventEmitter<TEvent> &
  EventSubscriber<TEvent>;

export function createEventBus<TEvent extends DomainEvent>(): EventBus<TEvent> {
  const listeners = new Map<string, Set<EventHandler<TEvent>>>();

  const bus = {
    emit(event: TEvent) {
      const handlers = listeners.get(event.type);
      if (!handlers) {
        return;
      }

      // Iterate over a shallow copy so a listener unsubscribing during `emit`
      // never skips other registered listeners.
      for (const handler of [...handlers]) {
        handler(event);
      }
    },

    on(type: TEvent["type"], handler: EventHandler<TEvent>) {
      let handlers = listeners.get(type);
      if (!handlers) {
        handlers = new Set();
        listeners.set(type, handlers);
      }

      handlers.add(handler);

      return () => {
        handlers.delete(handler);
        if (handlers.size === 0) {
          listeners.delete(type);
        }
      };
    },
  };

  // Runtime implementation accepts every topic in `TEvent`, matching the distributed
  // per-topic overload intersection exposed by `EventBus<TEvent>`.
  return bus as unknown as EventBus<TEvent>;
}
