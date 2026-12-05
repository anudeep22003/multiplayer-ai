import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "@/index.css";
import { App } from "@/App";
import { AppRuntimeProvider } from "@/app/AppRuntimeContext";
import { createAppRuntime } from "@/app/runtime";
import { readSession } from "@/features/login/session";
import { ThemeProvider } from "@/features/theme/theme-provider";

// Create the app runtime once at module scope so React re-renders never reset
// TanStack Query cache or re-register central EventBus subscriptions.
const runtime = createAppRuntime(() => readSession()?.userId ?? null);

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
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </AppRuntimeProvider>
    </ThemeProvider>
  </StrictMode>,
);
