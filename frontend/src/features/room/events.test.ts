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
    role: "user",
    senderId: "user-1",
    senderUsername: "alice",
    model: null,
    status: "complete",
    seq: 0,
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

  it("accumulates AI stream chunks in seq order and reconciles on completion", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<RoomEvent>();
    const dispose = registerRoomEvents(bus, queryClient);

    const pending = makeMessage({
      id: "ai-1",
      threadId: "t-1",
      role: "assistant",
      senderId: null,
      senderUsername: null,
      model: "mock-v1",
      status: "streaming",
      seq: 0,
      content: "",
    });

    bus.emit({
      type: "ai.stream.started",
      threadId: "t-1",
      message: pending,
      source: "rest",
    });
    // WS start echo arrives after chunk 1 — must not wipe chunk 1.
    bus.emit({
      type: "ai.stream.chunk",
      threadId: "t-1",
      messageId: "ai-1",
      delta: "Hello",
      seq: 1,
    });
    bus.emit({
      type: "ai.stream.started",
      threadId: "t-1",
      message: pending,
      source: "ws",
    });
    // Duplicate seq 1 is ignored; seq 2 appends cleanly.
    bus.emit({
      type: "ai.stream.chunk",
      threadId: "t-1",
      messageId: "ai-1",
      delta: "Hello",
      seq: 1,
    });
    bus.emit({
      type: "ai.stream.chunk",
      threadId: "t-1",
      messageId: "ai-1",
      delta: " world!",
      seq: 2,
    });

    const midStream = queryClient.getQueryData<ReadonlyArray<Message>>(
      roomQueryKeys.messages("t-1"),
    );
    expect(midStream?.[0]).toMatchObject({
      status: "streaming",
      content: "Hello world!",
      seq: 2,
    });

    const finalized = {
      ...pending,
      status: "complete" as const,
      seq: 2,
      content: "Hello world!",
    };
    bus.emit({
      type: "message.confirmed",
      threadId: "t-1",
      message: finalized,
      source: "ws",
    });

    const cached = queryClient.getQueryData<ReadonlyArray<Message>>(
      roomQueryKeys.messages("t-1"),
    );
    expect(cached).toEqual([finalized]);

    dispose();
    queryClient.clear();
  });

  it("marks streaming message failed on ai.stream.failed", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<RoomEvent>();
    const dispose = registerRoomEvents(bus, queryClient);

    bus.emit({
      type: "ai.stream.started",
      threadId: "t-1",
      message: makeMessage({
        id: "ai-fail",
        role: "assistant",
        senderId: null,
        senderUsername: null,
        model: "mock-v1",
        status: "streaming",
        content: "",
      }),
      source: "ws",
    });
    bus.emit({
      type: "ai.stream.failed",
      threadId: "t-1",
      messageId: "ai-fail",
      error: "AI response generation failed",
    });

    const cached = queryClient.getQueryData<ReadonlyArray<Message>>(
      roomQueryKeys.messages("t-1"),
    );
    expect(cached?.[0].status).toBe("failed");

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
