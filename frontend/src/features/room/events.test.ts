import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { createEventBus } from "@/lib/event-bus";
import { roomQueryKeys } from "./api";
import type { Message, RoomEvent } from "./contracts";
import { registerRoomEvents } from "./events";

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    threadId: "t-1",
    senderId: "user-1",
    senderUsername: "alice",
    content: "hello",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("registerRoomEvents", () => {
  it("merges confirmed messages into the thread query cache and deduplicates echoes", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<RoomEvent>();
    const dispose = registerRoomEvents(bus, queryClient);

    const msg = makeMessage({ id: "m-1", threadId: "t-1" });
    bus.emit({
      type: "message.confirmed",
      threadId: "t-1",
      message: msg,
      source: "rest",
    });
    // Simulate a WebSocket broadcast echo arriving for the same message ID.
    bus.emit({
      type: "message.confirmed",
      threadId: "t-1",
      message: msg,
      source: "ws",
    });

    const cached = queryClient.getQueryData<ReadonlyArray<Message>>(
      roomQueryKeys.messages("t-1"),
    );
    expect(cached).toEqual([msg]);

    dispose();
    queryClient.clear();
  });

  it("invalidates the thread messages query on socket.reconnected to resync missed messages", () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const bus = createEventBus<RoomEvent>();
    const dispose = registerRoomEvents(bus, queryClient);

    bus.emit({ type: "socket.reconnected", threadId: "t-42" });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: roomQueryKeys.messages("t-42"),
    });

    dispose();
    queryClient.clear();
  });
});
