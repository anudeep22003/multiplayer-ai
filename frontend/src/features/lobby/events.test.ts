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

  it("ignores thread.joined when no user is signed in", () => {
    const queryClient = new QueryClient();
    const bus = createEventBus<LobbySubscribedEvent>();
    const dispose = registerLobbyEvents(bus, queryClient, () => null);

    bus.emit({ type: "thread.joined", thread: makeThread() });

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);

    dispose();
  });
});
