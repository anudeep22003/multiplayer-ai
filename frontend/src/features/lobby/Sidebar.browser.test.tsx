/**
 * Playwright Chromium integration tests for the Lobby vertical slice.
 *
 * Mounts the real `AppShell` + `useLobbyController` + `QueryClient` + `MemoryRouter`
 * against an injected fake `LobbyGateway`, verifying real DOM interactions, ARIA
 * semantics, and route transitions without mocking Axios or network globals.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { ApiError } from "@/api/client";
import { AppShell } from "@/app/AppShell";
import {
  JoinThreadPlaceholder,
  ThreadRoomPlaceholder,
  WorkspaceEmptyPane,
} from "@/app/RoutePlaceholders";
import type { Thread } from "@/domain/thread";
import { ThemeProvider } from "@/features/theme/theme-provider";
import type { LobbyGateway } from "./contracts";

const TEST_SESSION = { userId: "user-1", username: "alice" } as const;

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "thread-1",
    title: "Sprint Planning",
    inviteToken: "tok-1",
    createdBy: TEST_SESSION.userId,
    createdAt: "2026-11-28T10:00:00Z",
    updatedAt: "2026-11-28T10:00:00Z",
    ...overrides,
  };
}

function renderLobbyApp(
  gateway: LobbyGateway,
  options: { initialRoute?: string; onLogout?: () => void } = {},
) {
  // Disable retries in tests so error states render immediately instead of waiting on backoff.
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[options.initialRoute ?? "/"]}>
          <Routes>
            <Route
              element={
                <AppShell
                  session={TEST_SESSION}
                  onLogout={options.onLogout ?? vi.fn()}
                  lobbyGateway={gateway}
                />
              }
            >
              <Route index element={<WorkspaceEmptyPane />} />
              <Route path="t/:threadId" element={<ThreadRoomPlaceholder />} />
              <Route path="j" element={<JoinThreadPlaceholder />} />
              <Route
                path="j/:inviteToken"
                element={<JoinThreadPlaceholder />}
              />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe("Lobby Sidebar (browser)", () => {
  it("renders loading state then lists threads returned by LobbyGateway", async () => {
    let resolveThreads!: (threads: ReadonlyArray<Thread>) => void;
    const deferred = new Promise<ReadonlyArray<Thread>>((resolve) => {
      resolveThreads = resolve;
    });

    const gateway: LobbyGateway = {
      listThreads: vi.fn(() => deferred),
      createThread: vi.fn(),
    };

    const screen = await renderLobbyApp(gateway);

    await expect.element(screen.getByText("Loading threads…")).toBeVisible();

    resolveThreads([
      makeThread({ id: "t-1", title: "Alpha" }),
      makeThread({ id: "t-2", title: "Beta" }),
    ]);

    await expect
      .element(screen.getByRole("button", { name: "Alpha" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Beta" }))
      .toBeVisible();
  });

  it("renders empty state when LobbyGateway returns no threads", async () => {
    const gateway: LobbyGateway = {
      listThreads: vi.fn().mockResolvedValue([]),
      createThread: vi.fn(),
    };

    const screen = await renderLobbyApp(gateway);

    await expect
      .element(
        screen.getByText(
          "No threads yet. Create one above or join with an invite.",
        ),
      )
      .toBeVisible();
  });

  it("renders error state and reloads threads when clicking Retry", async () => {
    const listThreads = vi
      .fn<LobbyGateway["listThreads"]>()
      .mockRejectedValueOnce(new ApiError("network", "offline"))
      .mockResolvedValueOnce([makeThread({ id: "t-1", title: "Recovered" })]);

    const gateway: LobbyGateway = {
      listThreads,
      createThread: vi.fn(),
    };

    const screen = await renderLobbyApp(gateway);

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent(
        "Could not reach the server. Check your connection and try again.",
      );

    await screen.getByRole("button", { name: "Retry" }).click();

    await expect
      .element(screen.getByRole("button", { name: "Recovered" }))
      .toBeVisible();
    expect(listThreads).toHaveBeenCalledTimes(2);
  });

  it("creates a thread, prepends it in the sidebar, clears input, and navigates to /t/:id", async () => {
    const existing = makeThread({
      id: "t-old",
      title: "Earlier Thread",
      updatedAt: "2026-11-28T09:00:00Z",
    });
    const created = makeThread({
      id: "t-new",
      title: "Design Review",
      updatedAt: "2026-11-28T12:00:00Z",
    });

    const createThread = vi
      .fn<LobbyGateway["createThread"]>()
      .mockResolvedValue(created);
    const gateway: LobbyGateway = {
      listThreads: vi.fn().mockResolvedValue([existing]),
      createThread,
    };

    const screen = await renderLobbyApp(gateway);

    await expect
      .element(screen.getByRole("button", { name: "Earlier Thread" }))
      .toBeVisible();

    const input = screen.getByLabelText("New thread title");
    await input.fill("Design Review");
    await screen.getByRole("button", { name: "Create thread" }).click();

    expect(createThread).toHaveBeenCalledWith("Design Review");

    const newThreadButton = screen.getByRole("button", {
      name: "Design Review",
    });
    await expect.element(newThreadButton).toBeVisible();
    await expect
      .element(newThreadButton)
      .toHaveAttribute("aria-current", "page");
    await expect.element(input).toHaveValue("");
    await expect
      .element(screen.getByText(/Thread room placeholder for t-new/))
      .toBeVisible();
  });

  it("preserves draft title and shows role=alert on create failure, clearing alert on edit", async () => {
    const gateway: LobbyGateway = {
      listThreads: vi.fn().mockResolvedValue([]),
      createThread: vi
        .fn<LobbyGateway["createThread"]>()
        .mockRejectedValue(new ApiError("server", "boom", 500)),
    };

    const screen = await renderLobbyApp(gateway);

    const input = screen.getByLabelText("New thread title");
    await input.fill("Keep My Draft");
    await screen.getByRole("button", { name: "Create thread" }).click();

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Could not create thread. Try again.");
    await expect.element(input).toHaveValue("Keep My Draft");

    await input.fill("Keep My Draft!");
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  });

  it("navigates to /t/:id and highlights the active row when clicking a thread", async () => {
    const gateway: LobbyGateway = {
      listThreads: vi
        .fn()
        .mockResolvedValue([
          makeThread({ id: "t-1", title: "First" }),
          makeThread({ id: "t-2", title: "Second" }),
        ]),
      createThread: vi.fn(),
    };

    const screen = await renderLobbyApp(gateway);

    const secondButton = screen.getByRole("button", { name: "Second" });
    await secondButton.click();

    await expect.element(secondButton).toHaveAttribute("aria-current", "page");
    await expect
      .element(screen.getByText(/Thread room placeholder for t-2/))
      .toBeVisible();
  });

  it("navigates to /j when clicking Join thread", async () => {
    const gateway: LobbyGateway = {
      listThreads: vi.fn().mockResolvedValue([]),
      createThread: vi.fn(),
    };

    const screen = await renderLobbyApp(gateway);

    await screen.getByRole("button", { name: "Join thread" }).click();

    await expect
      .element(screen.getByText(/Join thread placeholder/))
      .toBeVisible();
  });
});
