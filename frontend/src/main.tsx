import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "@/index.css";
import { App } from "@/App";
import { configureApiAuth } from "@/api/client";
import { AppRuntimeProvider } from "@/app/AppRuntimeContext";
import { createAppRuntime } from "@/app/runtime";
import { createSupabaseAuthProvider } from "@/auth/supabaseAuth";
import type { UserId } from "@/domain/thread";
import { ThemeProvider } from "@/features/theme/theme-provider";

const authProvider = createSupabaseAuthProvider();

// Track canonical active userId in memory so createAppRuntime stays decoupled from localStorage.
let activeUserId: UserId | null = null;
const runtime = createAppRuntime(() => activeUserId);

configureApiAuth({
  getAccessToken: () => authProvider.getAccessToken(),
  refreshAccessToken: () => authProvider.refreshAccessToken(),
  onUnauthorized: () => {
    runtime.eventBus.emit({ type: "session.expired" });
  },
});

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root was not found in index.html.");
}

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider>
      <AppRuntimeProvider eventBus={runtime.eventBus}>
        <QueryClientProvider client={runtime.queryClient}>
          <BrowserRouter>
            <App
              authProvider={authProvider}
              onSessionChange={(session) => {
                activeUserId = session?.userId ?? null;
              }}
            />
          </BrowserRouter>
        </QueryClientProvider>
      </AppRuntimeProvider>
    </ThemeProvider>
  </StrictMode>,
);
