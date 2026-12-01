/**
 * Playwright Chromium integration tests for the Thread Room vertical slice
 * (`RoomPage` + `MessageList` + `MessageComposer` + cross-feature EventBus sync
 * bumping the active thread to the top of the Lobby sidebar).
 */

import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { ApiError } from "@/api/client";
import { AppRuntimeProvider } from "@/app/AppRuntimeContext";
import { AppShell } from "@/app/AppShell";
import { createAppRuntime } from "@/app/runtime";
import { WorkspaceEmptyPane } from "@/app/WorkspaceEmptyPane";
import type { Thread } from "@/domain/thread";
import type { LobbyGateway } from "@/features/lobby/contracts";
import { ThemeProvider } from "@/features/theme/theme-provider";
import type { Message, RoomGateway } from "./contracts";
import { RoomPage } from "./RoomPage";

const TEST_SESSION = { userId: "user-1", username: "alice" } as const;

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t-1",
    title: "Sprint Planning",
    inviteToken: "tok-12345678",
    createdBy: TEST_SESSION.userId,
    createdAt: "2026-12-01T09:00:00Z",
    updatedAt: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    threadId: "t-1",
    senderId: TEST_SESSION.userId,
    senderUsername: "alice",
    content: "Hello team",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

function renderRoomApp(options: {
  initialRoute?: string;
  lobbyGateway?: LobbyGateway;
  roomGateway: RoomGateway;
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
                      roomGateway={options.roomGateway}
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
  it("renders loading state then chronological messages", async () => {
    let resolveMessages!: (messages: ReadonlyArray<Message>) => void;
    const deferred = new Promise<ReadonlyArray<Message>>((resolve) => {
      resolveMessages = resolve;
    });

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi.fn(() => deferred),
        createMessage: vi.fn(),
      },
    });

    await expect.element(screen.getByText("Loading messages…")).toBeVisible();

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
    await expect.element(screen.getByText("bob")).toBeVisible();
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

  it("renders 403 forbidden state with a button that opens the Join modal", async () => {
    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi
          .fn()
          .mockRejectedValue(new ApiError("forbidden", "forbidden", 403)),
        createMessage: vi.fn(),
      },
    });

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("You are not a participant in this thread.");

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

  it("sends a message, clears composer draft, and bumps thread to the top of Lobby sidebar", async () => {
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
    });

    const composer = screen.getByLabelText("Message");
    await composer.fill("Bumping this thread");
    await screen.getByRole("button", { name: "Send" }).click();

    expect(createMessage).toHaveBeenCalledWith("t-1", "Bumping this thread");
    await expect.element(screen.getByText("Bumping this thread")).toBeVisible();
    await expect.element(composer).toHaveValue("");

    // Confirm EventBus bumped t-1 above t-2 in the Lobby sidebar list.
    const sidebarItems = screen
      .getByRole("navigation", { name: "Your threads" })
      .getByRole("button")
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

  it("resets composer draft when switching to another thread", async () => {
    const listMessages = vi
      .fn<RoomGateway["listMessages"]>()
      .mockImplementation(async (threadId) =>
        threadId === "t-1"
          ? [makeMessage({ id: "m-1", threadId: "t-1", content: "Thread 1" })]
          : [makeMessage({ id: "m-2", threadId: "t-2", content: "Thread 2" })],
      );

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
    });

    const composer = screen.getByLabelText("Message");
    await expect.element(screen.getByText("Thread 1")).toBeVisible();
    await composer.fill("Unsent draft for t-1");

    await screen.getByRole("button", { name: "Second" }).click();

    await expect.element(screen.getByText("Thread 2")).toBeVisible();
    await expect.element(composer).toHaveValue("");
  });
});
