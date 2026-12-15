/**
 * Playwright Chromium integration tests for core Thread Room flows
 * (feed states, messaging, send error recovery, and thread switching).
 */

import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import type { Message, RoomGateway } from "../contracts";
import {
  createFakeSocketGateway,
  makeMessage,
  makeThread,
  renderRoomApp,
  TEST_SESSION,
} from "./roomTestHarness";

describe("Thread Room (browser)", () => {
  it("renders loading state without connecting socket, then connects and shows Live once ready", async () => {
    let resolveMessages!: (messages: ReadonlyArray<Message>) => void;
    const deferred = new Promise<ReadonlyArray<Message>>((resolve) => {
      resolveMessages = resolve;
    });
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi.fn(() => deferred),
        createMessage: vi.fn(),
      },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Loading messages…")).toBeVisible();
    expect(fakeSocket.connections).toHaveLength(0);

    resolveMessages([
      makeMessage({
        id: "m-1",
        senderId: "user-2",
        senderUsername: "bob",
        content: "Hey Alice!",
      }),
      makeMessage({
        id: "m-2",
        senderId: TEST_SESSION.userId,
        senderUsername: "alice",
        content: "Hey Bob!",
        createdAt: "2026-12-01T10:01:00Z",
      }),
    ]);

    await expect.element(screen.getByText("Hey Alice!")).toBeVisible();
    await expect.element(screen.getByText("Hey Bob!")).toBeVisible();
    await expect.element(screen.getByText("Live")).toBeVisible();
    expect(fakeSocket.connections).toHaveLength(1);
    expect(fakeSocket.connections[0]?.params).toEqual({
      threadId: "t-1",
    });
  });

  it("renders empty state when thread has no messages", async () => {
    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi.fn().mockResolvedValue([]),
        createMessage: vi.fn(),
      },
    });

    await expect
      .element(
        screen.getByText(
          "No messages yet. Say hello to start the conversation.",
        ),
      )
      .toBeVisible();
  });

  it("renders 403 forbidden state without connecting socket and lets user open Join modal", async () => {
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi
          .fn()
          .mockRejectedValue(new ApiError("forbidden", "forbidden", 403)),
        createMessage: vi.fn(),
      },
      socketGateway: fakeSocket.gateway,
    });

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("You are not a participant in this thread.");
    expect(fakeSocket.connections).toHaveLength(0);

    await screen
      .getByRole("button", { name: "Join with an invite token" })
      .click();

    await expect.element(screen.getByRole("dialog")).toBeVisible();
  });

  it("renders error state and recovers when clicking Retry", async () => {
    const listMessages = vi
      .fn<RoomGateway["listMessages"]>()
      .mockRejectedValueOnce(new ApiError("network", "offline"))
      .mockResolvedValueOnce([makeMessage({ content: "Recovered message" })]);

    const screen = await renderRoomApp({
      roomGateway: { listMessages, createMessage: vi.fn() },
    });

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent(
        "Could not reach the server. Check your connection and try again.",
      );

    await screen.getByRole("button", { name: "Retry" }).click();

    await expect.element(screen.getByText("Recovered message")).toBeVisible();
    expect(listMessages).toHaveBeenCalledTimes(2);
  });

  it("sends a message, deduplicates its WebSocket echo, clears draft, and bumps Lobby sidebar", async () => {
    const olderThread = makeThread({
      id: "t-1",
      title: "Older Active Thread",
      updatedAt: "2026-12-01T08:00:00Z",
    });
    const newerThread = makeThread({
      id: "t-2",
      title: "Newer Thread",
      updatedAt: "2026-12-01T10:00:00Z",
    });

    const sentMessage = makeMessage({
      id: "m-sent",
      threadId: "t-1",
      content: "Bumping this thread",
      createdAt: "2026-12-01T12:00:00Z",
    });
    const createMessage = vi
      .fn<RoomGateway["createMessage"]>()
      .mockResolvedValue(sentMessage);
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
        createMessage,
      },
      socketGateway: fakeSocket.gateway,
    });

    const composer = screen.getByLabelText("Message");
    await composer.fill("Bumping this thread");
    await screen.getByRole("button", { name: "Send" }).click();

    expect(createMessage).toHaveBeenCalledWith("t-1", "Bumping this thread");
    await expect.element(screen.getByText("Bumping this thread")).toBeVisible();
    await expect.element(composer).toHaveValue("");

    // Simulate backend broadcasting the sender's own message back over WebSocket.
    fakeSocket.emitEvent({
      type: "user_message_created",
      threadId: "t-1",
      message: sentMessage,
    });

    expect(screen.getByText("Bumping this thread").elements()).toHaveLength(1);

    // Confirm EventBus bumped t-1 above t-2 in the Lobby sidebar list.
    const sidebarItems = screen
      .getByRole("navigation", { name: "Your threads" })
      .getByRole("listitem")
      .elements();
    expect(sidebarItems[0]?.textContent).toContain("Older Active Thread");
    expect(sidebarItems[1]?.textContent).toContain("Newer Thread");
  });

  it("preserves user draft and displays role=alert on send failure, clearing alert on edit", async () => {
    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi.fn().mockResolvedValue([]),
        createMessage: vi
          .fn()
          .mockRejectedValue(new ApiError("server", "500", 500)),
      },
    });

    const composer = screen.getByLabelText("Message");
    await composer.fill("Do not lose my draft");
    await screen.getByRole("button", { name: "Send" }).click();

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Could not send message. Try again.");
    await expect.element(composer).toHaveValue("Do not lose my draft");

    await composer.fill("Do not lose my draft!");
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  });

  it("resets composer draft and swaps WebSocket subscriptions when switching threads", async () => {
    const listMessages = vi
      .fn<RoomGateway["listMessages"]>()
      .mockImplementation(async (threadId) =>
        threadId === "t-1"
          ? [makeMessage({ id: "m-1", threadId: "t-1", content: "Thread 1" })]
          : [makeMessage({ id: "m-2", threadId: "t-2", content: "Thread 2" })],
      );
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      initialRoute: "/t/t-1",
      lobbyGateway: {
        listThreads: vi
          .fn()
          .mockResolvedValue([
            makeThread({ id: "t-1", title: "First" }),
            makeThread({ id: "t-2", title: "Second" }),
          ]),
        createThread: vi.fn(),
        renameThread: vi.fn(),
      },
      roomGateway: { listMessages, createMessage: vi.fn() },
      socketGateway: fakeSocket.gateway,
    });

    const composer = screen.getByLabelText("Message");
    await expect.element(screen.getByText("Thread 1")).toBeVisible();
    await composer.fill("Unsent draft for t-1");
    expect(fakeSocket.connections).toHaveLength(1);

    await screen.getByRole("button", { name: "Second" }).click();

    await expect.element(screen.getByText("Thread 2")).toBeVisible();
    await expect.element(composer).toHaveValue("");
    expect(fakeSocket.connections[0]?.close).toHaveBeenCalledTimes(1);
    expect(fakeSocket.connections).toHaveLength(2);
    expect(fakeSocket.connections[1]?.params.threadId).toBe("t-2");
  });
});
