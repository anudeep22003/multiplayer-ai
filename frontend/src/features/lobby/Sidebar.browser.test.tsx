/**
 * Playwright Chromium integration tests for the Lobby vertical slice.
 *
 * Mounts the real `AppShell` + `useLobbyController` + `createAppRuntime` + `MemoryRouter`
 * against an injected fake `LobbyGateway`, verifying real DOM interactions, ARIA
 * semantics, and route transitions without mocking Axios or network globals.
 */

import "@/index.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ApiError } from "@/api/client";
import { AppRuntimeProvider } from "@/app/AppRuntimeContext";
import { AppShell } from "@/app/AppShell";
import { createAppRuntime } from "@/app/runtime";
import { SIDEBAR_STORAGE_KEY } from "@/app/useSidebarPreference";
import { WorkspaceEmptyPane } from "@/app/WorkspaceEmptyPane";
import type { Thread } from "@/domain/thread";
import { ThemeProvider } from "@/features/theme/theme-provider";
import type { LobbyGateway } from "./contracts";

const TEST_SESSION = { userId: "user-1", username: "alice" } as const;

function ThreadRouteProbe() {
  const { threadId } = useParams();
  return <p>Active thread route: {threadId}</p>;
}

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "thread-1",
    title: "Sprint Planning",
    inviteToken: "tok-12345678",
    createdBy: TEST_SESSION.userId,
    aiStatus: "idle",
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
  const runtime = createAppRuntime(() => TEST_SESSION.userId, {
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <ThemeProvider>
      <AppRuntimeProvider eventBus={runtime.eventBus}>
        <QueryClientProvider client={runtime.queryClient}>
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
                <Route path="t/:threadId" element={<ThreadRouteProbe />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </AppRuntimeProvider>
    </ThemeProvider>,
  );
}

describe("Lobby Sidebar (browser)", () => {
  beforeEach(async () => {
    await page.viewport(1280, 720);
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
  });

  afterEach(() => {
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
  });
  it("renders loading state then lists threads returned by LobbyGateway", async () => {
    let resolveThreads!: (threads: ReadonlyArray<Thread>) => void;
    const deferred = new Promise<ReadonlyArray<Thread>>((resolve) => {
      resolveThreads = resolve;
    });

    const gateway: LobbyGateway = {
      listThreads: vi.fn(() => deferred),
      createThread: vi.fn(),
      renameThread: vi.fn(),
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
      renameThread: vi.fn(),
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
      renameThread: vi.fn(),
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
      renameThread: vi.fn(),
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
      .element(screen.getByText("Active thread route: t-new"))
      .toBeVisible();
  });

  it("preserves draft title and shows role=alert on create failure, clearing alert on edit", async () => {
    const gateway: LobbyGateway = {
      listThreads: vi.fn().mockResolvedValue([]),
      createThread: vi
        .fn<LobbyGateway["createThread"]>()
        .mockRejectedValue(new ApiError("server", "boom", 500)),
      renameThread: vi.fn(),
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

  it("navigates to /t/:id, highlights the active row, and shows Share in the workspace header", async () => {
    const gateway: LobbyGateway = {
      listThreads: vi
        .fn()
        .mockResolvedValue([
          makeThread({ id: "t-1", title: "First" }),
          makeThread({ id: "t-2", title: "Second" }),
        ]),
      createThread: vi.fn(),
      renameThread: vi.fn(),
    };

    const screen = await renderLobbyApp(gateway);

    await expect
      .element(screen.getByRole("button", { name: "Share" }))
      .not.toBeInTheDocument();

    const secondButton = screen.getByRole("button", { name: "Second" });
    await secondButton.click();

    await expect.element(secondButton).toHaveAttribute("aria-current", "page");
    await expect
      .element(screen.getByRole("heading", { name: "Second" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Share" }))
      .toBeVisible();
    await expect
      .element(screen.getByText("Active thread route: t-2"))
      .toBeVisible();
  });

  it("hides and shows the desktop sidebar via the header toggle and persists preference", async () => {
    const gateway: LobbyGateway = {
      listThreads: vi
        .fn()
        .mockResolvedValue([makeThread({ id: "t-1", title: "Alpha" })]),
      createThread: vi.fn(),
      renameThread: vi.fn(),
    };

    const firstMount = await renderLobbyApp(gateway);

    await expect
      .element(firstMount.getByRole("complementary", { name: "Threads lobby" }))
      .toBeVisible();

    const hideButton = firstMount.getByRole("button", { name: "Hide sidebar" });
    await expect.element(hideButton).toHaveAttribute("aria-expanded", "true");
    await hideButton.click();

    await expect
      .element(firstMount.getByRole("complementary", { name: "Threads lobby" }))
      .not.toBeInTheDocument();
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("false");

    const showButton = firstMount.getByRole("button", { name: "Show sidebar" });
    await expect.element(showButton).toHaveAttribute("aria-expanded", "false");

    await firstMount.unmount();

    // Remounting reads the persisted hidden state from localStorage.
    const secondMount = await renderLobbyApp(gateway);
    await expect
      .element(
        secondMount.getByRole("complementary", { name: "Threads lobby" }),
      )
      .not.toBeInTheDocument();

    await secondMount.getByRole("button", { name: "Show sidebar" }).click();

    await expect
      .element(
        secondMount.getByRole("complementary", { name: "Threads lobby" }),
      )
      .toBeVisible();
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("true");
  });

  it("renames a thread via the three-dot menu and modal without reordering", async () => {
    const newer = makeThread({
      id: "t-2",
      title: "Newer Thread",
      updatedAt: "2026-11-28T12:00:00Z",
    });
    const older = makeThread({
      id: "t-1",
      title: "Untitled Thread",
      updatedAt: "2026-11-28T09:00:00Z",
    });
    const renameThread = vi
      .fn<LobbyGateway["renameThread"]>()
      .mockResolvedValue({ ...older, title: "Roadmap Discussion" });

    const screen = await renderLobbyApp(
      {
        listThreads: vi.fn().mockResolvedValue([newer, older]),
        createThread: vi.fn(),
        renameThread,
      },
      { initialRoute: "/t/t-1" },
    );

    await expect
      .element(screen.getByRole("heading", { name: "Untitled Thread" }))
      .toBeVisible();

    await screen
      .getByRole("button", { name: "Thread options for Untitled Thread" })
      .click();
    await screen.getByRole("menuitem", { name: "Rename" }).click();

    const dialog = screen.getByRole("dialog", { name: "Rename thread" });
    await expect.element(dialog).toBeVisible();

    const input = dialog.getByLabelText("Thread name");
    await expect.element(input).toHaveValue("Untitled Thread");
    await expect
      .element(dialog.getByRole("button", { name: "Save" }))
      .toBeDisabled();

    await input.fill("  Roadmap Discussion  ");
    await dialog.getByRole("button", { name: "Save" }).click();

    expect(renameThread).toHaveBeenCalledWith("t-1", "Roadmap Discussion");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("heading", { name: "Roadmap Discussion" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Roadmap Discussion" }))
      .toBeVisible();

    const rows = screen
      .getByRole("navigation", { name: "Your threads" })
      .getByRole("listitem")
      .elements();
    expect(rows[0]?.textContent).toContain("Newer Thread");
    expect(rows[1]?.textContent).toContain("Roadmap Discussion");
  });

  it("validates empty titles and preserves draft with role=alert on rename failure", async () => {
    const thread = makeThread({ id: "t-1", title: "Untitled Thread" });
    const renameThread = vi
      .fn<LobbyGateway["renameThread"]>()
      .mockRejectedValueOnce(new ApiError("server", "boom", 500))
      .mockResolvedValueOnce({ ...thread, title: "Saved After Retry" });

    const screen = await renderLobbyApp({
      listThreads: vi.fn().mockResolvedValue([thread]),
      createThread: vi.fn(),
      renameThread,
    });

    await screen
      .getByRole("button", { name: "Thread options for Untitled Thread" })
      .click();
    await screen.getByRole("menuitem", { name: "Rename" }).click();

    const dialog = screen.getByRole("dialog", { name: "Rename thread" });
    const input = dialog.getByLabelText("Thread name");
    const saveButton = dialog.getByRole("button", { name: "Save" });

    await input.fill("   ");
    await expect
      .element(dialog.getByText("Thread title cannot be empty."))
      .toBeVisible();
    await expect.element(saveButton).toBeDisabled();

    await input.fill("Draft That Fails");
    await saveButton.click();

    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent("Could not rename thread. Try again.");
    await expect.element(input).toHaveValue("Draft That Fails");

    await input.fill("Saved After Retry");
    await expect.element(dialog.getByRole("alert")).not.toBeInTheDocument();
    await saveButton.click();

    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Saved After Retry" }))
      .toBeVisible();
  });

  it("supports the same three-dot rename flow inside the mobile drawer", async () => {
    const thread = makeThread({ id: "t-1", title: "Untitled Thread" });
    const renameThread = vi
      .fn<LobbyGateway["renameThread"]>()
      .mockResolvedValue({ ...thread, title: "Mobile Renamed" });

    await page.viewport(390, 844);
    try {
      const screen = await renderLobbyApp(
        {
          listThreads: vi.fn().mockResolvedValue([thread]),
          createThread: vi.fn(),
          renameThread,
        },
        { initialRoute: "/t/t-1" },
      );

      await screen.getByRole("button", { name: "Open threads menu" }).click();

      const optionsButton = screen.getByRole("button", {
        name: "Thread options for Untitled Thread",
      });
      await expect.element(optionsButton).toBeVisible();
      await optionsButton.click();
      await screen.getByRole("menuitem", { name: "Rename" }).click();

      const dialog = screen.getByRole("dialog", { name: "Rename thread" });
      await expect.element(dialog).toBeVisible();

      await dialog.getByLabelText("Thread name").fill("Mobile Renamed");
      await dialog.getByRole("button", { name: "Save" }).click();

      expect(renameThread).toHaveBeenCalledWith("t-1", "Mobile Renamed");
      await expect.element(dialog).not.toBeInTheDocument();
      await expect
        .element(screen.getByRole("heading", { name: "Mobile Renamed" }))
        .toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: "Mobile Renamed" }))
        .toBeVisible();
    } finally {
      await page.viewport(1280, 720);
    }
  });
});
