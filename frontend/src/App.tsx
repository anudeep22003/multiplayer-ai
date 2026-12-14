import { useCallback, useEffect } from "react";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import type { ProfileGateway } from "@/api/profile";
import { AppGuideContent } from "@/app/AppGuideContent";
import { useAppEventBus } from "@/app/AppRuntimeContext";
import { AppShell } from "@/app/AppShell";
import { WorkspaceEmptyPane } from "@/app/WorkspaceEmptyPane";
import type { AuthProvider, Session } from "@/auth/contracts";
import { consumeReturnTo, saveReturnTo } from "@/auth/returnTo";
import type { JoinGateway } from "@/features/join/contracts";
import type { LobbyGateway } from "@/features/lobby/contracts";
import { CompleteProfileForm } from "@/features/login/CompleteProfileForm";
import { GoogleSignInCard } from "@/features/login/GoogleSignInCard";
import { StarfieldBackground } from "@/features/login/StarfieldBackground";
import { useAuthSession } from "@/features/login/useAuthSession";
import { RoomPage } from "@/features/room/RoomPage";

export interface AppProps {
  readonly authProvider: AuthProvider;
  readonly profileGateway?: ProfileGateway;
  readonly lobbyGateway?: LobbyGateway;
  readonly joinGateway?: JoinGateway;
  readonly onSessionChange?: (session: Session | null) => void;
}

export function App({
  authProvider,
  profileGateway,
  lobbyGateway,
  joinGateway,
  onSessionChange,
}: AppProps) {
  const eventBus = useAppEventBus();
  const location = useLocation();
  const navigate = useNavigate();

  const handleSignedOut = useCallback(() => {
    // Clear server caches and return to `/` so a subsequent user never inherits a prior route.
    eventBus.emit({ type: "session.signed_out" });
    navigate("/", { replace: true });
  }, [eventBus, navigate]);

  const {
    state,
    signInWithGoogle,
    completeProfile,
    signOut,
    handleSessionExpired,
    clearError,
  } = useAuthSession({
    authProvider,
    profileGateway,
    onSessionChange,
    onSignedOut: handleSignedOut,
  });

  useEffect(() => {
    return eventBus.on("session.expired", () => {
      void handleSessionExpired();
    });
  }, [eventBus, handleSessionExpired]);

  useEffect(() => {
    if (state.status !== "authenticated") {
      return;
    }

    const returnTo = consumeReturnTo();
    if (returnTo) {
      navigate(returnTo, { replace: true });
      return;
    }

    const params = new URLSearchParams(location.search);
    if (params.has("code")) {
      params.delete("code");
      const nextSearch = params.toString();
      navigate(
        {
          pathname: location.pathname,
          search: nextSearch ? `?${nextSearch}` : "",
        },
        { replace: true },
      );
    }
  }, [location.pathname, location.search, navigate, state.status]);

  function handleStartGoogleSignIn() {
    const params = new URLSearchParams(location.search);
    if (!params.has("code")) {
      saveReturnTo(`${location.pathname}${location.search}`);
    }

    void signInWithGoogle();
  }

  function handleLogout() {
    void signOut();
  }

  if (state.status === "bootstrapping") {
    return (
      <main className="grid min-h-svh place-items-center bg-muted/40 p-5">
        <p className="text-sm text-muted-foreground">Loading session…</p>
      </main>
    );
  }

  if (state.status === "unauthenticated" || state.status === "signingIn") {
    const error = state.status === "unauthenticated" ? state.error : undefined;

    return (
      <main className="relative grid min-h-svh place-items-center overflow-hidden bg-muted/40 p-5 md:p-8">
        <StarfieldBackground />

        <div className="relative z-10 grid w-full max-w-4xl grid-cols-1 items-center gap-6 md:grid-cols-[1.2fr_1fr] md:gap-8">
          <section className="space-y-6 rounded-xl border bg-card/90 p-6 text-card-foreground shadow-xs backdrop-blur-[2px] md:p-7">
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">
                Multiplayer AI
              </h1>
              <p className="text-base text-muted-foreground">
                Shared AI chat rooms with your friends.
              </p>
            </div>

            <AppGuideContent />
          </section>

          <section className="order-first w-full rounded-xl border bg-card/95 p-7 text-card-foreground shadow-xs backdrop-blur-[2px] md:order-last">
            <GoogleSignInCard
              loading={state.status === "signingIn"}
              error={error}
              onSignInWithGoogle={handleStartGoogleSignIn}
            />
          </section>
        </div>
      </main>
    );
  }

  if (state.status === "needsProfile") {
    return (
      <main className="grid min-h-svh place-items-center bg-muted/40 p-5">
        <section className="w-full max-w-sm rounded-xl border bg-card p-7 text-card-foreground shadow-xs">
          <CompleteProfileForm
            key={state.suggestedUsername}
            defaultUsername={state.suggestedUsername}
            submitting={state.submitting}
            error={state.error}
            onSubmit={(username) => {
              void completeProfile(username);
            }}
            onEdit={clearError}
            onSignOut={handleLogout}
          />
        </section>
      </main>
    );
  }

  return (
    <Routes>
      <Route
        element={
          <AppShell
            session={state.session}
            onLogout={handleLogout}
            lobbyGateway={lobbyGateway}
            joinGateway={joinGateway}
          />
        }
      >
        <Route index element={<WorkspaceEmptyPane />} />
        <Route
          path="t/:threadId"
          element={<RoomPage currentUserId={state.session.userId} />}
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
