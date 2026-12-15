/**
 * Playwright Chromium integration tests for Thread Room real-time WebSocket
 * delivery, reconnect resync, and window-focus refetch gating.
 */

import { focusManager } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { RoomGateway } from "../contracts";
import {
  createFakeSocketGateway,
  makeMessage,
  makeThread,
  renderRoomApp,
} from "./roomTestHarness";

describe("Thread Room real-time sync (browser)", () => {
  it("renders live WebSocket messages from other participants and bumps Lobby sidebar", async () => {
    const olderThread = makeThread({
      id: "t-1",
      title: "Active Chat",
      updatedAt: "2026-12-01T08:00:00Z",
    });
    const newerThread = makeThread({
      id: "t-2",
      title: "Other Chat",
      updatedAt: "2026-12-01T10:00:00Z",
    });
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      initialRoute: "/t/t-1",
      lobbyGateway: {
        listThreads: vi.fn().mockResolvedValue([newerThread, olderThread]),
        createThread: vi.fn(),
        renameThread: vi.fn(),
      },
      roomGateway: {
        listMessages: vi.fn().mockResolvedValue([]),
        createMessage: vi.fn(),
      },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Live")).toBeVisible();

    fakeSocket.emitEvent({
      type: "user_message_created",
      threadId: "t-1",
      message: makeMessage({
        id: "m-live-bob",
        threadId: "t-1",
        senderId: "user-2",
        senderUsername: "bob",
        content: "Live push from Bob!",
        createdAt: "2026-12-01T12:30:00Z",
      }),
    });

    await expect.element(screen.getByText("Live push from Bob!")).toBeVisible();

    const sidebarItems = screen
      .getByRole("navigation", { name: "Your threads" })
      .getByRole("listitem")
      .elements();
    expect(sidebarItems[0]?.textContent).toContain("Active Chat");
  });

  it("shows Offline + Reconnect when disconnected and resyncs messages on reconnect", async () => {
    const listMessages = vi
      .fn<RoomGateway["listMessages"]>()
      .mockResolvedValueOnce([makeMessage({ id: "m-1", content: "Initial" })])
      .mockResolvedValueOnce([
        makeMessage({ id: "m-1", content: "Initial" }),
        makeMessage({
          id: "m-2",
          content: "Missed while offline",
          createdAt: "2026-12-01T10:05:00Z",
        }),
      ]);
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      roomGateway: { listMessages, createMessage: vi.fn() },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Initial")).toBeVisible();

    fakeSocket.emitStatus("disconnected");
    await expect
      .element(screen.getByText("Offline — live updates paused"))
      .toBeVisible();

    await screen.getByRole("button", { name: "Reconnect" }).click();
    expect(fakeSocket.connections[0]?.reconnect).toHaveBeenCalledTimes(1);

    fakeSocket.emitStatus("connected");
    fakeSocket.emitReconnected();

    await expect
      .element(screen.getByText("Missed while offline"))
      .toBeVisible();
    expect(listMessages).toHaveBeenCalledTimes(2);
  });

  it("skips refetchOnWindowFocus while WebSocket is connected and refetches when disconnected", async () => {
    const listMessages = vi
      .fn<RoomGateway["listMessages"]>()
      .mockResolvedValue([makeMessage({ id: "m-1", content: "Initial" })]);
    const fakeSocket = createFakeSocketGateway(true);

    try {
      const screen = await renderRoomApp({
        roomGateway: { listMessages, createMessage: vi.fn() },
        socketGateway: fakeSocket.gateway,
      });

      await expect.element(screen.getByText("Live")).toBeVisible();
      expect(listMessages).toHaveBeenCalledTimes(1);

      // Focus switch while Live must NOT refetch.
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await Promise.resolve();
      expect(listMessages).toHaveBeenCalledTimes(1);

      // Drop socket and refocus -> must refetch to catch missed updates.
      fakeSocket.emitStatus("disconnected");
      await expect
        .element(screen.getByText("Offline — live updates paused"))
        .toBeVisible();

      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => {
        expect(listMessages).toHaveBeenCalledTimes(2);
      });
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it("updates sidebar and header titles live on thread_updated without reordering", async () => {
    const olderThread = makeThread({
      id: "t-1",
      title: "Untitled Thread",
      updatedAt: "2026-12-01T08:00:00Z",
    });
    const newerThread = makeThread({
      id: "t-2",
      title: "Other Chat",
      updatedAt: "2026-12-01T10:00:00Z",
    });
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      initialRoute: "/t/t-1",
      lobbyGateway: {
        listThreads: vi.fn().mockResolvedValue([newerThread, olderThread]),
        createThread: vi.fn(),
        renameThread: vi.fn(),
      },
      roomGateway: {
        listMessages: vi.fn().mockResolvedValue([]),
        createMessage: vi.fn(),
      },
      socketGateway: fakeSocket.gateway,
    });

    await expect
      .element(screen.getByRole("heading", { name: "Untitled Thread" }))
      .toBeVisible();

    fakeSocket.emitEvent({
      type: "thread_updated",
      threadId: "t-1",
      title: "Q4 Architecture Review",
    });

    await expect
      .element(screen.getByRole("heading", { name: "Q4 Architecture Review" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Q4 Architecture Review" }))
      .toBeVisible();

    // Order must be preserved (newerThread stays first).
    const sidebarRows = screen
      .getByRole("navigation", { name: "Your threads" })
      .getByRole("listitem")
      .elements();
    expect(sidebarRows[0]?.textContent).toContain("Other Chat");
    expect(sidebarRows[1]?.textContent).toContain("Q4 Architecture Review");
  });
});
