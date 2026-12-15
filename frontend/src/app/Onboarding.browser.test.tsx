/**
 * Playwright Chromium integration tests for the shared onboarding guide across
 * the login screen, the logged-in `/` empty pane, and the header `?` About modal.
 */

import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { App } from "@/App";
import type { ProfileGateway } from "@/api/profile";
import { GITHUB_PROFILE_URL, GITHUB_REPO_URL } from "@/app/AppGuideContent";
import { AppRuntimeProvider } from "@/app/AppRuntimeContext";
import { AppShell } from "@/app/AppShell";
import { createAppRuntime } from "@/app/runtime";
import { WorkspaceEmptyPane } from "@/app/WorkspaceEmptyPane";
import type { AuthProvider } from "@/auth/contracts";
import type { LobbyGateway } from "@/features/lobby/contracts";
import { ThemeProvider } from "@/features/theme/theme-provider";

const TEST_SESSION = { userId: "user-1", username: "alice" } as const;

function createUnauthenticatedProvider(): AuthProvider {
  return {
    getInitialPrincipal: vi.fn(async () => null),
    getAccessToken: vi.fn(async () => null),
    refreshAccessToken: vi.fn(async () => null),
    signInWithGoogle: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    subscribe: vi.fn(() => () => {}),
  };
}

function createFakeProfileGateway(): ProfileGateway {
  return {
    getProfile: vi.fn(async () => null),
    saveProfile: vi.fn(async () => TEST_SESSION),
  };
}

function createFakeLobbyGateway(): LobbyGateway {
  return {
    listThreads: vi.fn(async () => []),
    createThread: vi.fn(async () => {
      throw new Error("not expected");
    }),
    renameThread: vi.fn(async () => {
      throw new Error("not expected");
    }),
  };
}

async function renderLoggedInShell(initialRoute = "/") {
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
          <MemoryRouter initialEntries={[initialRoute]}>
            <Routes>
              <Route
                element={
                  <AppShell
                    session={TEST_SESSION}
                    onLogout={vi.fn()}
                    lobbyGateway={createFakeLobbyGateway()}
                  />
                }
              >
                <Route index element={<WorkspaceEmptyPane />} />
                <Route path="t/:threadId" element={<div>Thread view</div>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </AppRuntimeProvider>
    </ThemeProvider>,
  );
}

describe("Onboarding guide & About modal (browser)", () => {
  it("renders the onboarding guide alongside Google sign-in for unauthenticated visitors", async () => {
    const runtime = createAppRuntime(() => null, {
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    const screen = await render(
      <ThemeProvider>
        <AppRuntimeProvider eventBus={runtime.eventBus}>
          <QueryClientProvider client={runtime.queryClient}>
            <MemoryRouter initialEntries={["/"]}>
              <App
                authProvider={createUnauthenticatedProvider()}
                profileGateway={createFakeProfileGateway()}
                lobbyGateway={createFakeLobbyGateway()}
              />
            </MemoryRouter>
          </QueryClientProvider>
        </AppRuntimeProvider>
      </ThemeProvider>,
    );

    await expect
      .element(
        screen.getByRole("heading", { name: "Multiplayer AI", exact: true }),
      )
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Continue with Google" }))
      .toBeVisible();
    await expect
      .element(
        screen.getByText(
          "Create a thread and share the invite link with your friends.",
        ),
      )
      .toBeVisible();
    await expect.element(screen.getByText("Text-based games")).toBeVisible();
    await expect
      .element(screen.getByText("Discussing a startup idea together"))
      .toBeVisible();
    await expect
      .element(screen.getByText("Long-distance relationship games"))
      .toBeVisible();

    const repoLink = screen.getByRole("link", {
      name: /check it out on GitHub/i,
    });
    await expect.element(repoLink).toHaveAttribute("href", GITHUB_REPO_URL);
    await expect.element(repoLink).toHaveAttribute("target", "_blank");

    const profileLink = screen.getByRole("link", { name: /my GitHub/i });
    await expect
      .element(profileLink)
      .toHaveAttribute("href", GITHUB_PROFILE_URL);
    await expect.element(profileLink).toHaveAttribute("target", "_blank");
  });

  it("renders the onboarding guide on the empty workspace pane at /", async () => {
    const screen = await renderLoggedInShell("/");

    await expect
      .element(screen.getByText("Welcome to Multiplayer AI"))
      .toBeVisible();
    await expect
      .element(
        screen.getByText(
          "Trigger Ask AI whenever you want AI to help out with something.",
        ),
      )
      .toBeVisible();
    await expect
      .element(screen.getByText("Long-distance relationship games"))
      .toBeVisible();
  });

  it("opens and closes the About Multiplayer AI dialog from the header ? button", async () => {
    const screen = await renderLoggedInShell("/t/thread-1");

    await expect.element(screen.getByText("Thread view")).toBeVisible();
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();

    await screen.getByRole("button", { name: "About Multiplayer AI" }).click();

    const dialog = screen.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    await expect
      .element(dialog.getByText("About Multiplayer AI"))
      .toBeVisible();
    await expect
      .element(
        dialog.getByText(
          "Create a thread and share the invite link with your friends.",
        ),
      )
      .toBeVisible();
    await expect
      .element(dialog.getByRole("link", { name: /check it out on GitHub/i }))
      .toHaveAttribute("href", GITHUB_REPO_URL);

    await dialog.getByRole("button", { name: "Close" }).click();
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  });
});
