/**
 * Playwright Chromium integration tests for the Join Modal, Share button, and
 * cross-feature `thread.joined` EventBus sync into the Lobby sidebar.
 */

import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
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
import type { JoinGateway } from "./contracts";

const TEST_SESSION = { userId: "user-1", username: "bob" } as const;

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "thread-shared",
    title: "Shared Architecture",
    inviteToken: "validToken1234567890",
    createdBy: "user-2",
    aiStatus: "idle",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="location-probe" className="sr-only">
      {location.pathname + location.search}
    </output>
  );
}

function renderJoinApp(options: {
  initialRoute?: string;
  lobbyGateway?: LobbyGateway;
  joinGateway?: JoinGateway;
  writeClipboard?: (text: string) => Promise<void>;
}) {
  const runtime = createAppRuntime(() => TEST_SESSION.userId, {
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  const lobbyGateway: LobbyGateway = options.lobbyGateway ?? {
    listThreads: vi.fn().mockResolvedValue([]),
    createThread: vi.fn(),
    renameThread: vi.fn(),
  };

  const joinGateway: JoinGateway = options.joinGateway ?? {
    joinThread: vi.fn(),
  };

  return render(
    <ThemeProvider>
      <AppRuntimeProvider eventBus={runtime.eventBus}>
        <QueryClientProvider client={runtime.queryClient}>
          <MemoryRouter initialEntries={[options.initialRoute ?? "/"]}>
            <LocationProbe />
            <Routes>
              <Route
                element={
                  <AppShell
                    session={TEST_SESSION}
                    onLogout={vi.fn()}
                    lobbyGateway={lobbyGateway}
                    joinGateway={joinGateway}
                    writeClipboard={options.writeClipboard}
                  />
                }
              >
                <Route index element={<WorkspaceEmptyPane />} />
                <Route path="t/:threadId" element={<p>Thread room view</p>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </AppRuntimeProvider>
    </ThemeProvider>,
  );
}

describe("Join Modal & Share Button (browser)", () => {
  it("opens from header Join button and shows live valid/invalid token indicators", async () => {
    const screen = await renderJoinApp({});

    await screen.getByRole("button", { name: "Join" }).click();

    const dialog = screen.getByRole("dialog");
    await expect.element(dialog).toBeVisible();

    const input = screen.getByLabelText("Invite token");
    const submitButton = dialog.getByRole("button", { name: "Join" });

    await expect.element(submitButton).toBeDisabled();

    await input.fill("not a valid link https://example.com");
    await expect
      .element(dialog.getByText("Invalid invite token."))
      .toBeVisible();
    await expect.element(submitButton).toBeDisabled();

    await input.fill("validToken1234567890");
    await expect.element(dialog.getByText("Valid token")).toBeVisible();
    await expect.element(submitButton).toBeEnabled();
  });

  it("auto-opens with token pre-filled from /?jt=<token> and strips ?jt when closed", async () => {
    const screen = await renderJoinApp({
      initialRoute: "/?jt=prefilledToken12345",
    });

    const dialog = screen.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    await expect
      .element(screen.getByLabelText("Invite token"))
      .toHaveValue("prefilledToken12345");
    await expect.element(dialog.getByText("Valid token")).toBeVisible();

    await dialog.getByRole("button", { name: "Close" }).click();

    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId("location-probe"))
      .toHaveTextContent("/");
  });

  it("joins a thread, updates the Lobby sidebar via EventBus, closes modal, and navigates to /t/:id", async () => {
    const joined = makeThread({
      id: "t-joined",
      title: "Multiplayer Sync",
      inviteToken: "joinMeToken123456",
    });
    const joinThread = vi
      .fn<JoinGateway["joinThread"]>()
      .mockResolvedValue(joined);

    const screen = await renderJoinApp({
      initialRoute: "/?jt=joinMeToken123456",
      joinGateway: { joinThread },
    });

    const dialog = screen.getByRole("dialog");
    await dialog.getByRole("button", { name: "Join" }).click();

    expect(joinThread).toHaveBeenCalledWith("joinMeToken123456");

    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId("location-probe"))
      .toHaveTextContent("/t/t-joined");

    const sidebarItem = screen.getByRole("button", {
      name: "Multiplayer Sync",
    });
    await expect.element(sidebarItem).toBeVisible();
    await expect.element(sidebarItem).toHaveAttribute("aria-current", "page");
  });

  it("shows 404 server error in modal and clears it when the user edits the token", async () => {
    const joinThread = vi
      .fn<JoinGateway["joinThread"]>()
      .mockRejectedValue(new ApiError("not_found", "thread not found", 404));

    const screen = await renderJoinApp({
      initialRoute: "/?jt=missingToken12345",
      joinGateway: { joinThread },
    });

    const dialog = screen.getByRole("dialog");
    await dialog.getByRole("button", { name: "Join" }).click();

    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent(
        "Thread not found. Check the invite token and try again.",
      );

    await screen.getByLabelText("Invite token").fill("anotherToken12345");
    await expect.element(dialog.getByRole("alert")).not.toBeInTheDocument();
  });

  it("copies the short /?jt= share link and displays confirmation feedback", async () => {
    const thread = makeThread({
      id: "t-share",
      title: "Shareable Thread",
      inviteToken: "shareTok12345678",
    });
    const writeClipboard = vi.fn().mockResolvedValue(undefined);

    const screen = await renderJoinApp({
      initialRoute: "/t/t-share",
      lobbyGateway: {
        listThreads: vi.fn().mockResolvedValue([thread]),
        createThread: vi.fn(),
        renameThread: vi.fn(),
      },
      writeClipboard,
    });

    const shareButton = screen.getByRole("button", { name: "Share" });
    await expect.element(shareButton).toBeVisible();

    await shareButton.click();

    expect(writeClipboard).toHaveBeenCalledWith(
      `${window.location.origin}/?jt=shareTok12345678`,
    );
    await expect
      .element(screen.getByText("Link copied — share with your friend"))
      .toBeVisible();
  });
});
