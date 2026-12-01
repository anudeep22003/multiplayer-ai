/**
 * Generic typed in-memory event bus (domain-free, zero React imports).
 *
 * Abstraction purpose:
 * - Decouples cross-feature event producers (e.g. Join, Room, WebSockets) from
 *   consumers (e.g. Lobby sidebar cache sync) without sibling imports.
 * - Stateless synchronous pub/sub (not a queue): `emit` immediately invokes every
 *   listener registered for `event.type`; `on` returns an unsubscribe function.
 */

export type DomainEvent = { readonly type: string };

type EventOfType<
  TEvent extends DomainEvent,
  TType extends TEvent["type"],
> = Extract<TEvent, { readonly type: TType }>;

type EventHandler<TEvent> = (event: TEvent) => void;

export interface EventBus<TEvent extends DomainEvent> {
  emit(event: TEvent): void;
  on<TType extends TEvent["type"]>(
    type: TType,
    handler: EventHandler<EventOfType<TEvent, TType>>,
  ): () => void;
}

export function createEventBus<TEvent extends DomainEvent>(): EventBus<TEvent> {
  const listeners = new Map<string, Set<EventHandler<TEvent>>>();

  return {
    emit(event) {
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

    on(type, handler) {
      let handlers = listeners.get(type);
      if (!handlers) {
        handlers = new Set();
        listeners.set(type, handlers);
      }

      const typedHandler = handler as EventHandler<TEvent>;
      handlers.add(typedHandler);

      return () => {
        handlers.delete(typedHandler);
        if (handlers.size === 0) {
          listeners.delete(type);
        }
      };
    },
  };
}
