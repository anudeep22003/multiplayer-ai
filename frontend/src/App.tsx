import { Navigate, Route, Routes, useNavigate } from "react-router";
import { useAppEventBus } from "@/app/AppRuntimeContext";
import { AppShell } from "@/app/AppShell";
import { WorkspaceEmptyPane } from "@/app/WorkspaceEmptyPane";
import { LoginForm } from "@/features/login/LoginForm";
import { useLogin } from "@/features/login/useLogin";
import { RoomPage } from "@/features/room/RoomPage";

export function App() {
  const { state, handleLogin, handleLogout, clearLoginError } = useLogin();
  const eventBus = useAppEventBus();
  const navigate = useNavigate();

  function handleLogoutAndReset() {
    handleLogout();
    // Emit `session.signed_out` so runtime clears server caches, and return to `/`
    // so a subsequent user signing in never inherits a previous user's route.
    eventBus.emit({ type: "session.signed_out" });
    navigate("/", { replace: true });
  }

  // Render the login gate without mutating the URL so invite deep links (`/?jt=<token>`)
  // or thread URLs (`/t/:threadId`) survive login automatically.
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
        <Route
          path="t/:threadId"
          element={<RoomPage currentUserId={state.session.userId} />}
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
