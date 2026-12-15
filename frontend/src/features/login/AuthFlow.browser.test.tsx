/**
 * Playwright Chromium integration tests for Google Sign-In, onboarding,
 * deep-link preservation, returning user boot, and logout cache cleanup.
 */

import { QueryClientProvider } from "@tanstack/react-query";
import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from "axios";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { App } from "@/App";
import { api, configureApiAuth } from "@/api/client";
import type { ProfileGateway } from "@/api/profile";
import { AppRuntimeProvider } from "@/app/AppRuntimeContext";
import { createAppRuntime } from "@/app/runtime";
import type {
  AuthPrincipal,
  AuthProvider,
  AuthProviderEvent,
} from "@/auth/contracts";
import { consumeReturnTo } from "@/auth/returnTo";
import type { UserId } from "@/domain/thread";
import type { JoinGateway } from "@/features/join/contracts";
import type { LobbyGateway } from "@/features/lobby/contracts";
import { ThemeProvider } from "@/features/theme/theme-provider";

function createFakeAuthProvider(
  initialPrincipal: AuthPrincipal | null,
  options: { refreshTokenResult?: string | null } = {},
) {
  const listeners = new Set<(event: AuthProviderEvent) => void>();
  const signInWithGoogle = vi.fn(async () => {});
  const signOut = vi.fn(async () => {});
  const refreshAccessToken = vi.fn(
    async () => options.refreshTokenResult ?? null,
  );

  const provider: AuthProvider = {
    getInitialPrincipal: vi.fn(async () => initialPrincipal),
    getAccessToken: vi.fn(async () => initialPrincipal?.accessToken ?? null),
    refreshAccessToken,
    signInWithGoogle,
    signOut,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    provider,
    signInWithGoogle,
    signOut,
    refreshAccessToken,
    emit(event: AuthProviderEvent) {
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

function createFakeLobbyGateway(): LobbyGateway {
  return {
    listThreads: vi.fn(async () => []),
    createThread: vi.fn(async () => {
      throw new Error("not used in auth flow test");
    }),
    renameThread: vi.fn(async () => {
      throw new Error("not used in auth flow test");
    }),
  };
}

function createFakeJoinGateway(): JoinGateway {
  return {
    joinThread: vi.fn(async () => ({
      id: "thread-joined",
      title: "Invited Thread",
      inviteToken: "tok-123",
      createdBy: "owner-1",
      aiStatus: "idle" as const,
      createdAt: "2026-12-13T10:00:00Z",
      updatedAt: "2026-12-13T10:00:00Z",
    })),
  };
}

async function mountApp(options: {
  authProvider: AuthProvider;
  profileGateway: ProfileGateway;
  lobbyGateway?: LobbyGateway;
  joinGateway?: JoinGateway;
  initialRoute?: string;
}) {
  let activeUserId: UserId | null = null;
  const runtime = createAppRuntime(() => activeUserId, {
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  const screen = await render(
    <ThemeProvider>
      <AppRuntimeProvider eventBus={runtime.eventBus}>
        <QueryClientProvider client={runtime.queryClient}>
          <MemoryRouter initialEntries={[options.initialRoute ?? "/"]}>
            <App
              authProvider={options.authProvider}
              profileGateway={options.profileGateway}
              lobbyGateway={options.lobbyGateway ?? createFakeLobbyGateway()}
              joinGateway={options.joinGateway ?? createFakeJoinGateway()}
              onSessionChange={(session) => {
                activeUserId = session?.userId ?? null;
              }}
            />
          </MemoryRouter>
        </QueryClientProvider>
      </AppRuntimeProvider>
    </ThemeProvider>,
  );

  return { screen, runtime, getActiveUserId: () => activeUserId };
}

describe("AuthFlow", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    configureApiAuth(null);
  });

  it("renders Google sign-in for unauthenticated users and stashes invite deep link", async () => {
    const auth = createFakeAuthProvider(null);
    const profileGateway: ProfileGateway = {
      getProfile: vi.fn(async () => null),
      saveProfile: vi.fn(async () => {
        throw new Error("not expected");
      }),
    };

    const { screen } = await mountApp({
      authProvider: auth.provider,
      profileGateway,
      initialRoute: "/?jt=tok-123",
    });

    const button = screen.getByRole("button", {
      name: "Continue with Google",
    });
    await expect.element(button).toBeVisible();
    await button.click();

    expect(auth.signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(consumeReturnTo()).toBe("/?jt=tok-123");
  });

  it("pre-fills Google first name on 404 GET /me, allows editing, submits PUT /me, and restores deep link", async () => {
    window.sessionStorage.setItem(
      "multiplayer-ai:auth:returnTo",
      "/?jt=tok-123",
    );

    const auth = createFakeAuthProvider({
      accessToken: "jwt-abc",
      suggestedUsername: "ada",
    });
    const saveProfile = vi.fn(async (username: string) => ({
      userId: "user-ada",
      username,
    }));
    const profileGateway: ProfileGateway = {
      getProfile: vi.fn(async () => null),
      saveProfile,
    };
    const joinGateway = createFakeJoinGateway();

    const { screen, getActiveUserId } = await mountApp({
      authProvider: auth.provider,
      profileGateway,
      joinGateway,
      initialRoute: "/?code=pkce-code-1",
    });

    const input = screen.getByLabelText("Username");
    await expect.element(input).toHaveValue("ada");

    await input.fill("Lovelace");
    await screen.getByRole("button", { name: "Continue" }).click();

    expect(saveProfile).toHaveBeenCalledWith("lovelace");
    await expect.element(screen.getByText("lovelace")).toBeVisible();
    expect(getActiveUserId()).toBe("user-ada");
    // Restored `/?jt=tok-123` auto-opens the Join Thread modal pre-filled with the invite token.
    await expect.element(screen.getByRole("dialog")).toBeVisible();
    await expect.element(screen.getByRole("textbox")).toHaveValue("tok-123");
  });

  it("starts blank when OAuth metadata has no candidate and validates before submitting PUT /me", async () => {
    const auth = createFakeAuthProvider({
      accessToken: "jwt-abc",
      suggestedUsername: "",
    });
    const saveProfile = vi.fn(async (username: string) => ({
      userId: "user-2",
      username,
    }));
    const profileGateway: ProfileGateway = {
      getProfile: vi.fn(async () => null),
      saveProfile,
    };

    const { screen } = await mountApp({
      authProvider: auth.provider,
      profileGateway,
    });

    const input = screen.getByLabelText("Username");
    await expect.element(input).toHaveValue("");

    await screen.getByRole("button", { name: "Continue" }).click();
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Please enter a username.");
    expect(saveProfile).not.toHaveBeenCalled();

    await input.fill("two words");
    await screen.getByRole("button", { name: "Continue" }).click();
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Username cannot contain spaces.");
    expect(saveProfile).not.toHaveBeenCalled();

    await input.fill("grace");
    await screen.getByRole("button", { name: "Continue" }).click();
    expect(saveProfile).toHaveBeenCalledWith("grace");
    await expect.element(screen.getByText("grace")).toBeVisible();
  });

  it("enters workspace directly for returning users and clears caches on logout", async () => {
    const auth = createFakeAuthProvider({
      accessToken: "jwt-returning",
      suggestedUsername: "ada",
    });
    const profileGateway: ProfileGateway = {
      getProfile: vi.fn(async () => ({ userId: "user-1", username: "ada" })),
      saveProfile: vi.fn(async () => {
        throw new Error("not expected");
      }),
    };

    const { screen, runtime, getActiveUserId } = await mountApp({
      authProvider: auth.provider,
      profileGateway,
    });

    await expect.element(screen.getByText("ada")).toBeVisible();
    expect(getActiveUserId()).toBe("user-1");

    runtime.queryClient.setQueryData(["probe"], "cached-value");
    expect(runtime.queryClient.getQueryData(["probe"])).toBe("cached-value");

    await screen.getByRole("button", { name: "Log out" }).click();

    expect(auth.signOut).toHaveBeenCalledTimes(1);
    await expect
      .element(screen.getByRole("button", { name: "Continue with Google" }))
      .toBeVisible();
    expect(getActiveUserId()).toBeNull();
    expect(runtime.queryClient.getQueryData(["probe"])).toBeUndefined();
  });

  it("signs out, clears caches, and shows session-expired alert on unrecoverable 401", async () => {
    const auth = createFakeAuthProvider(
      {
        accessToken: "jwt-stale",
        suggestedUsername: "ada",
      },
      { refreshTokenResult: null },
    );
    const profileGateway: ProfileGateway = {
      getProfile: vi.fn(async () => ({ userId: "user-1", username: "ada" })),
      saveProfile: vi.fn(async () => {
        throw new Error("not expected");
      }),
    };

    const { screen, runtime, getActiveUserId } = await mountApp({
      authProvider: auth.provider,
      profileGateway,
    });

    await expect.element(screen.getByText("ada")).toBeVisible();
    runtime.queryClient.setQueryData(["probe"], "cached-before-401");

    configureApiAuth({
      getAccessToken: () => auth.provider.getAccessToken(),
      refreshAccessToken: () => auth.provider.refreshAccessToken(),
      onUnauthorized: () => {
        runtime.eventBus.emit({ type: "session.expired" });
      },
    });

    await expect(
      api.get("/threads", {
        adapter: async (config: InternalAxiosRequestConfig) => {
          throw new AxiosError(
            "Unauthorized",
            "ERR_BAD_REQUEST",
            config,
            null,
            {
              data: null,
              status: 401,
              statusText: "Unauthorized",
              headers: new AxiosHeaders(),
              config,
            },
          );
        },
      }),
    ).rejects.toThrow();

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Your session expired. Please sign in again.");
    await expect
      .element(screen.getByRole("button", { name: "Continue with Google" }))
      .toBeVisible();
    expect(auth.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(getActiveUserId()).toBeNull();
    expect(runtime.queryClient.getQueryData(["probe"])).toBeUndefined();
  });
});
