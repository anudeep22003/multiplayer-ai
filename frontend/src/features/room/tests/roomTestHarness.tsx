/**
 * Shared Playwright browser test harness for Thread Room integration specs.
 *
 * Provides deterministic thread/message factories, a controllable fake
 * `ThreadSocketGateway`, and `renderRoomApp` wired to an isolated `AppRuntime`.
 */

import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import { vi } from "vitest";
import { render } from "vitest-browser-react";
import { AppRuntimeProvider } from "@/app/AppRuntimeContext";
import { AppShell } from "@/app/AppShell";
import { createAppRuntime } from "@/app/runtime";
import { WorkspaceEmptyPane } from "@/app/WorkspaceEmptyPane";
import type { Thread, ThreadId } from "@/domain/thread";
import type { LobbyGateway } from "@/features/lobby/contracts";
import { ThemeProvider } from "@/features/theme/theme-provider";
import type {
  Message,
  RoomGateway,
  ServerThreadEvent,
  SocketConnectionStatus,
  ThreadSocketGateway,
  ThreadSocketHandlers,
} from "../contracts";
import { RoomPage } from "../RoomPage";

export const TEST_SESSION = { userId: "user-1", username: "alice" } as const;

export function makeThread(overrides: Partial<Thread> = {}): Thread {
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

export function makeMessage(overrides: Partial<Message> = {}): Message {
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

export interface RecordedSocketConnection {
  readonly params: { readonly threadId: ThreadId };
  readonly handlers: ThreadSocketHandlers;
  readonly close: ReturnType<typeof vi.fn>;
  readonly reconnect: ReturnType<typeof vi.fn>;
}

/** Deterministic controllable fake `ThreadSocketGateway` for browser tests. */
export function createFakeSocketGateway(autoConnect = true) {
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

export function renderRoomApp(options: {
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
    renameThread: vi.fn(),
  };

  const socketGateway =
    options.socketGateway ?? createFakeSocketGateway(true).gateway;
  const roomGateway: RoomGateway = {
    triggerAI: vi.fn(),
    requestWSTicket: vi.fn().mockResolvedValue("ticket-1"),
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
