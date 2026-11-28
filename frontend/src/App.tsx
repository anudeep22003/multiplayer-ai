import { useQueryClient } from "@tanstack/react-query";
import { Navigate, Route, Routes, useNavigate } from "react-router";
import { AppShell } from "@/app/AppShell";
import {
  JoinThreadPlaceholder,
  ThreadRoomPlaceholder,
  WorkspaceEmptyPane,
} from "@/app/RoutePlaceholders";
import { LoginForm } from "@/features/login/LoginForm";
import { useLogin } from "@/features/login/useLogin";

export function App() {
  const { state, handleLogin, handleLogout, clearLoginError } = useLogin();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  function handleLogoutAndReset() {
    handleLogout();
    // Clear cached server data and return to `/` on explicit logout so a subsequent
    // user signing in on the same browser never sees prior cache or hits a 403 route.
    queryClient.clear();
    navigate("/", { replace: true });
  }

  // Render the login gate without mutating the URL so deep links like `/j/:inviteToken`
  // or `/t/:threadId` are preserved automatically once sign-in completes.
  if (state.status !== "signedIn") {
    const error = state.status === "failed" ? state.error : undefined;

    return (
      <main className="grid min-h-svh place-items-center bg-muted/40 p-5">
        <section className="w-full max-w-sm space-y-6 rounded-xl border bg-card p-7 text-card-foreground shadow-xs">
          <LoginForm
            loading={state.status === "submitting"}
            onLogin={handleLogin}
            onEdit={clearLoginError}
          />

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </section>
      </main>
    );
  }

  return (
    <Routes>
      <Route
        element={
          <AppShell session={state.session} onLogout={handleLogoutAndReset} />
        }
      >
        <Route index element={<WorkspaceEmptyPane />} />
        <Route path="t/:threadId" element={<ThreadRoomPlaceholder />} />
        <Route path="j" element={<JoinThreadPlaceholder />} />
        <Route path="j/:inviteToken" element={<JoinThreadPlaceholder />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
