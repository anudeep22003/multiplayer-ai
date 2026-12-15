import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { Thread } from "@/domain/thread";
import { createEventBus } from "@/lib/event-bus";
import { lobbyQueryKeys } from "./api";
import { type LobbySubscribedEvent, registerLobbyEvents } from "./events";

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "thread-1",
    title: "Joined Thread",
    inviteToken: "tok-12345678",
    createdBy: "user-2",
    aiStatus: "idle",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("registerLobbyEvents", () => {
  it("upserts a joined thread into the active user's threads query cache", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<LobbySubscribedEvent>();
    const existing = makeThread({
      id: "t-old",
      updatedAt: "2026-12-01T09:00:00Z",
    });
    const joined = makeThread({
      id: "t-new",
      updatedAt: "2026-12-01T11:00:00Z",
    });

    queryClient.setQueryData(lobbyQueryKeys.list("user-1"), [existing]);
    const dispose = registerLobbyEvents(bus, queryClient, () => "user-1");

    bus.emit({ type: "thread.joined", thread: joined });

    const cached = queryClient.getQueryData<ReadonlyArray<Thread>>(
      lobbyQueryKeys.list("user-1"),
    );
    expect(cached?.map((t) => t.id)).toEqual(["t-new", "t-old"]);

    dispose();
    queryClient.clear();
  });

  it("bumps thread activity to the top on message.confirmed", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<LobbySubscribedEvent>();
    const newer = makeThread({
      id: "t-2",
      updatedAt: "2026-12-01T10:00:00Z",
    });
    const older = makeThread({
      id: "t-1",
      updatedAt: "2026-12-01T09:00:00Z",
    });

    queryClient.setQueryData(lobbyQueryKeys.list("user-1"), [newer, older]);
    const dispose = registerLobbyEvents(bus, queryClient, () => "user-1");

    bus.emit({
      type: "message.confirmed",
      threadId: "t-1",
      message: { createdAt: "2026-12-01T12:00:00Z" },
    });

    const cached = queryClient.getQueryData<ReadonlyArray<Thread>>(
      lobbyQueryKeys.list("user-1"),
    );
    expect(cached?.map((t) => t.id)).toEqual(["t-1", "t-2"]);
    expect(cached?.[0].updatedAt).toBe("2026-12-01T12:00:00Z");

    dispose();
    queryClient.clear();
  });

  it("ignores events when no user is signed in", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<LobbySubscribedEvent>();
    const dispose = registerLobbyEvents(bus, queryClient, () => null);

    bus.emit({ type: "thread.joined", thread: makeThread() });
    bus.emit({
      type: "message.confirmed",
      threadId: "thread-1",
      message: { createdAt: "2026-12-01T12:00:00Z" },
    });

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);

    dispose();
  });

  it("updates thread title in place without reordering on thread.updated", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<LobbySubscribedEvent>();
    const newer = makeThread({
      id: "t-2",
      title: "Newer",
      updatedAt: "2026-12-01T10:00:00Z",
    });
    const older = makeThread({
      id: "t-1",
      title: "Older",
      updatedAt: "2026-12-01T09:00:00Z",
    });

    queryClient.setQueryData(lobbyQueryKeys.list("user-1"), [newer, older]);
    const dispose = registerLobbyEvents(bus, queryClient, () => "user-1");

    bus.emit({
      type: "thread.updated",
      threadId: "t-1",
      title: "Live Renamed",
    });

    const cached = queryClient.getQueryData<ReadonlyArray<Thread>>(
      lobbyQueryKeys.list("user-1"),
    );
    expect(cached?.map((t) => t.id)).toEqual(["t-2", "t-1"]);
    expect(cached?.[1].title).toBe("Live Renamed");
    expect(cached?.[1].updatedAt).toBe("2026-12-01T09:00:00Z");

    dispose();
    queryClient.clear();
  });

  it("invalidates the thread list on socket.reconnected so missed renames resync", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<LobbySubscribedEvent>();
    queryClient.setQueryData(lobbyQueryKeys.list("user-1"), [makeThread()]);

    const dispose = registerLobbyEvents(bus, queryClient, () => "user-1");
    bus.emit({ type: "socket.reconnected", threadId: "thread-1" });

    const state = queryClient.getQueryState(lobbyQueryKeys.list("user-1"));
    expect(state?.isInvalidated).toBe(true);

    dispose();
    queryClient.clear();
  });
});
