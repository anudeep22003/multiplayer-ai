/**
 * Playwright Chromium integration tests for the Thread Room vertical slice
 * (`RoomPage` + `MessageList` + `MessageComposer` + `useThreadSocket` + EventBus sync).
 */

import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { ApiError } from "@/api/client";
import { AppRuntimeProvider } from "@/app/AppRuntimeContext";
import { AppShell } from "@/app/AppShell";
import { createAppRuntime } from "@/app/runtime";
import { WorkspaceEmptyPane } from "@/app/WorkspaceEmptyPane";
import type { Thread, ThreadId, UserId } from "@/domain/thread";
import type { LobbyGateway } from "@/features/lobby/contracts";
import { ThemeProvider } from "@/features/theme/theme-provider";
import type {
  Message,
  RoomGateway,
  ServerThreadEvent,
  SocketConnectionStatus,
  ThreadSocketGateway,
  ThreadSocketHandlers,
} from "./contracts";
import { RoomPage } from "./RoomPage";

const TEST_SESSION = { userId: "user-1", username: "alice" } as const;

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t-1",
    title: "Sprint Planning",
    inviteToken: "tok-12345678",
    createdBy: TEST_SESSION.userId,
    aiStatus: "idle",
    createdAt: "2026-12-01T09:00:00Z",
    updatedAt: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    threadId: "t-1",
    role: "user",
    senderId: TEST_SESSION.userId,
    senderUsername: "alice",
    model: null,
    status: "complete",
    seq: 0,
    content: "Hello team",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

interface RecordedSocketConnection {
  readonly params: { readonly threadId: ThreadId; readonly userId: UserId };
  readonly handlers: ThreadSocketHandlers;
  readonly close: ReturnType<typeof vi.fn>;
  readonly reconnect: ReturnType<typeof vi.fn>;
}

/** Deterministic controllable fake `ThreadSocketGateway` for browser tests. */
function createFakeSocketGateway(autoConnect = true) {
  const connections: RecordedSocketConnection[] = [];

  const gateway: ThreadSocketGateway = {
    connect(params, handlers) {
      const close = vi.fn();
      const reconnect = vi.fn();
      connections.push({ params, handlers, close, reconnect });

      if (autoConnect) {
        handlers.onStatusChange("connected");
      }

      return { close, reconnect };
    },
  };

  return {
    gateway,
    connections,
    emitStatus(status: SocketConnectionStatus, index = connections.length - 1) {
      connections[index]?.handlers.onStatusChange(status);
    },
    emitEvent(event: ServerThreadEvent, index = connections.length - 1) {
      connections[index]?.handlers.onEvent(event);
    },
    emitReconnected(index = connections.length - 1) {
      connections[index]?.handlers.onReconnected();
    },
  };
}

function renderRoomApp(options: {
  initialRoute?: string;
  lobbyGateway?: LobbyGateway;
  roomGateway: Partial<RoomGateway> &
    Pick<RoomGateway, "listMessages" | "createMessage">;
  socketGateway?: ThreadSocketGateway;
}) {
  const runtime = createAppRuntime(() => TEST_SESSION.userId, {
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  const lobbyGateway: LobbyGateway = options.lobbyGateway ?? {
    listThreads: vi.fn().mockResolvedValue([makeThread()]),
    createThread: vi.fn(),
  };

  const socketGateway =
    options.socketGateway ?? createFakeSocketGateway(true).gateway;
  const roomGateway: RoomGateway = {
    triggerAI: vi.fn(),
    ...options.roomGateway,
  };

  return render(
    <ThemeProvider>
      <AppRuntimeProvider eventBus={runtime.eventBus}>
        <QueryClientProvider client={runtime.queryClient}>
          <MemoryRouter initialEntries={[options.initialRoute ?? "/t/t-1"]}>
            <Routes>
              <Route
                element={
                  <AppShell
                    session={TEST_SESSION}
                    onLogout={vi.fn()}
                    lobbyGateway={lobbyGateway}
                  />
                }
              >
                <Route index element={<WorkspaceEmptyPane />} />
                <Route
                  path="t/:threadId"
                  element={
                    <RoomPage
                      currentUserId={TEST_SESSION.userId}
                      roomGateway={roomGateway}
                      socketGateway={socketGateway}
                    />
                  }
                />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </AppRuntimeProvider>
    </ThemeProvider>,
  );
}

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
      userId: TEST_SESSION.userId,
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
      .getByRole("button")
      .elements();
    expect(sidebarItems[0]?.textContent).toContain("Older Active Thread");
    expect(sidebarItems[1]?.textContent).toContain("Newer Thread");
  });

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
      .getByRole("button")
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

  it("disables Ask AI on an empty thread and enables it once a message exists", async () => {
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi.fn().mockResolvedValue([]),
        createMessage: vi.fn().mockResolvedValue(makeMessage({ id: "m-1" })),
      },
      socketGateway: fakeSocket.gateway,
    });

    const askButton = screen.getByRole("button", { name: "Ask AI" });
    await expect.element(askButton).toBeDisabled();

    await screen.getByLabelText("Message").fill("Hello AI");
    await screen.getByRole("button", { name: "Send" }).click();

    await expect.element(askButton).toBeEnabled();
  });

  it("triggers Ask AI, keeps Send usable mid-stream, streams chunks live, and reconciles on completion", async () => {
    const olderThread = makeThread({
      id: "t-1",
      title: "AI Active Thread",
      updatedAt: "2026-12-01T08:00:00Z",
    });
    const newerThread = makeThread({
      id: "t-2",
      title: "Newer Thread",
      updatedAt: "2026-12-01T10:00:00Z",
    });

    const pendingAI = makeMessage({
      id: "ai-1",
      threadId: "t-1",
      role: "assistant",
      senderId: null,
      senderUsername: null,
      model: "mock-v1",
      status: "streaming",
      seq: 0,
      content: "",
      createdAt: "2026-12-01T11:00:00Z",
    });

    const triggerAI = vi
      .fn<RoomGateway["triggerAI"]>()
      .mockResolvedValue(pendingAI);
    const createMessage = vi
      .fn<RoomGateway["createMessage"]>()
      .mockResolvedValue(
        makeMessage({
          id: "m-mid",
          content: "Chatting while AI streams",
          createdAt: "2026-12-01T11:00:01Z",
        }),
      );
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      initialRoute: "/t/t-1",
      lobbyGateway: {
        listThreads: vi.fn().mockResolvedValue([newerThread, olderThread]),
        createThread: vi.fn(),
      },
      roomGateway: {
        listMessages: vi
          .fn()
          .mockResolvedValue([makeMessage({ id: "m-1", content: "Prompt?" })]),
        createMessage,
        triggerAI,
      },
      socketGateway: fakeSocket.gateway,
    });

    await screen.getByRole("button", { name: "Ask AI" }).click();
    expect(triggerAI).toHaveBeenCalledWith("t-1");

    // Disabled Ask AI placeholder ("Thinking…") while Send remains enabled for human chat.
    await expect.element(screen.getByText("Thinking…")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "AI is responding…" }))
      .toBeDisabled();

    await screen.getByLabelText("Message").fill("Chatting while AI streams");
    await screen.getByRole("button", { name: "Send" }).click();
    await expect
      .element(screen.getByText("Chatting while AI streams"))
      .toBeVisible();

    // Streamed WebSocket chunks render incrementally.
    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-1",
      delta: "Live answer ",
      seq: 1,
    });
    await expect.element(screen.getByText("Live answer")).toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-1",
      delta: "complete.",
      seq: 2,
    });
    await expect
      .element(screen.getByText("Live answer complete."))
      .toBeVisible();

    // Completion finalizes the row, bumps Lobby sidebar order, and keeps Ask AI disabled
    // with a follow-up hint until another user message arrives.
    fakeSocket.emitEvent({
      type: "ai_stream_completed",
      threadId: "t-1",
      message: {
        ...pendingAI,
        status: "complete",
        seq: 2,
        content: "Live answer complete.",
        createdAt: "2026-12-01T12:00:00Z",
      },
    });

    await expect
      .element(screen.getByRole("button", { name: "Ask AI" }))
      .toBeDisabled();
    await expect
      .element(screen.getByText("Send a message to ask AI again."))
      .toBeVisible();

    const sidebarItems = screen
      .getByRole("navigation", { name: "Your threads" })
      .getByRole("button")
      .elements();
    expect(sidebarItems[0]?.textContent).toContain("AI Active Thread");

    // Sending or receiving a new human message hides the hint and re-enables Ask AI.
    fakeSocket.emitEvent({
      type: "user_message_created",
      threadId: "t-1",
      message: makeMessage({
        id: "m-follow-up",
        content: "Follow-up prompt",
        createdAt: "2026-12-01T12:01:00Z",
      }),
    });

    await expect
      .element(screen.getByText("Send a message to ask AI again."))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Ask AI" }))
      .toBeEnabled();
  });

  it("renders live AI stream on viewer tab, handles ai_stream_failed, and displays 409 conflicts", async () => {
    const fakeSocket = createFakeSocketGateway(true);
    const triggerAI = vi
      .fn<RoomGateway["triggerAI"]>()
      .mockRejectedValue(new ApiError("conflict", "busy", 409));

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi
          .fn()
          .mockResolvedValue([makeMessage({ id: "m-1", content: "Hi" })]),
        createMessage: vi.fn(),
        triggerAI,
      },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Live")).toBeVisible();

    // Viewer receives ai_stream_started -> chunk -> failed from another user's trigger.
    fakeSocket.emitEvent({
      type: "ai_stream_started",
      threadId: "t-1",
      messageId: "ai-viewer-1",
      model: "mock-v1",
      createdAt: "2026-12-01T10:05:00Z",
    });

    await expect
      .element(screen.getByRole("button", { name: "AI is responding…" }))
      .toBeDisabled();

    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-viewer-1",
      delta: "Partial output",
      seq: 1,
    });
    await expect.element(screen.getByText("Partial output")).toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_failed",
      threadId: "t-1",
      messageId: "ai-viewer-1",
      error: "AI response generation failed",
    });

    await expect
      .element(screen.getByText("AI response failed. Try Ask AI again."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Ask AI" }))
      .toBeEnabled();

    // Simulate 409 Conflict if another user grabbed the lock milliseconds earlier.
    await screen.getByRole("button", { name: "Ask AI" }).click();
    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .toBeVisible();
  });

  it("clears 409 Conflict error once ai_stream_started or ai_stream_completed arrives over WebSocket", async () => {
    const fakeSocket = createFakeSocketGateway(true);
    const triggerAI = vi
      .fn<RoomGateway["triggerAI"]>()
      .mockRejectedValue(new ApiError("conflict", "busy", 409));

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi
          .fn()
          .mockResolvedValue([makeMessage({ id: "m-1", content: "Hi" })]),
        createMessage: vi.fn(),
        triggerAI,
      },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Live")).toBeVisible();

    // 409 shows banner initially, then clears as soon as ai_stream_started arrives.
    await screen.getByRole("button", { name: "Ask AI" }).click();
    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_started",
      threadId: "t-1",
      messageId: "ai-race-1",
      model: "mock-v1",
      createdAt: "2026-12-01T10:05:00Z",
    });

    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .not.toBeInTheDocument();
    await expect.element(screen.getByText("Thinking…")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "AI is responding…" }))
      .toBeDisabled();

    // Complete stream, post a follow-up human message to re-enable Ask AI, trigger another
    // 409, and verify direct ai_stream_completed clears it too.
    fakeSocket.emitEvent({
      type: "ai_stream_completed",
      threadId: "t-1",
      message: makeMessage({
        id: "ai-race-1",
        role: "assistant",
        senderId: null,
        senderUsername: null,
        model: "mock-v1",
        status: "complete",
        seq: 1,
        content: "Done 1",
        createdAt: "2026-12-01T10:05:05Z",
      }),
    });

    fakeSocket.emitEvent({
      type: "user_message_created",
      threadId: "t-1",
      message: makeMessage({
        id: "m-2",
        content: "Follow up",
        createdAt: "2026-12-01T10:05:30Z",
      }),
    });

    await expect
      .element(screen.getByRole("button", { name: "Ask AI" }))
      .toBeEnabled();

    await screen.getByRole("button", { name: "Ask AI" }).click();
    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_completed",
      threadId: "t-1",
      message: makeMessage({
        id: "ai-race-2",
        role: "assistant",
        senderId: null,
        senderUsername: null,
        model: "mock-v1",
        status: "complete",
        seq: 1,
        content: "Done 2",
        createdAt: "2026-12-01T10:06:00Z",
      }),
    });

    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .not.toBeInTheDocument();
    await expect.element(screen.getByText("Done 2")).toBeVisible();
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

  it("preserves live streamed chunks when an in-flight reconnect refetch resolves with stale seq: 0", async () => {
    let resolveRefetch!: (messages: ReadonlyArray<Message>) => void;
    const inFlightRefetch = new Promise<ReadonlyArray<Message>>((resolve) => {
      resolveRefetch = resolve;
    });

    const initialMsg = makeMessage({ id: "m-1", content: "Prompt?" });
    const listMessages = vi
      .fn<RoomGateway["listMessages"]>()
      .mockResolvedValueOnce([initialMsg])
      .mockImplementationOnce(() => inFlightRefetch);
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      roomGateway: { listMessages, createMessage: vi.fn() },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Prompt?")).toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_started",
      threadId: "t-1",
      messageId: "ai-race",
      model: "mock-v1",
      createdAt: "2026-12-01T11:00:00Z",
    });
    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-race",
      delta: "Live ",
      seq: 1,
    });
    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-race",
      delta: "chunks",
      seq: 2,
    });
    await expect.element(screen.getByText("Live chunks")).toBeVisible();

    // Trigger reconnect invalidation -> holds listMessages in flight.
    fakeSocket.emitReconnected();
    await vi.waitFor(() => {
      expect(listMessages).toHaveBeenCalledTimes(2);
    });

    // While HTTP refetch is mid-air, chunk 3 arrives.
    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-race",
      delta: " streaming",
      seq: 3,
    });
    await expect
      .element(screen.getByText("Live chunks streaming"))
      .toBeVisible();

    // Now resolve the HTTP refetch with Postgres's older seq: 0 streaming row.
    resolveRefetch([
      initialMsg,
      makeMessage({
        id: "ai-race",
        role: "assistant",
        senderId: null,
        senderUsername: null,
        model: "mock-v1",
        status: "streaming",
        seq: 0,
        content: "",
        createdAt: "2026-12-01T11:00:00Z",
      }),
    ]);
    await Promise.resolve();

    // Live streamed chunks must survive, and seq 4 appends right onto seq 3.
    await expect
      .element(screen.getByText("Live chunks streaming"))
      .toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-race",
      delta: " smoothly.",
      seq: 4,
    });
    await expect
      .element(screen.getByText("Live chunks streaming smoothly."))
      .toBeVisible();
  });
});
