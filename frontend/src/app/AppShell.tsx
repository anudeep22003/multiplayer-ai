/**
 * Authenticated Workspace Shell layout (`/` parent route).
 *
 * Abstraction purpose:
 * - Instantiates `useLobbyController` once at the persistent layout boundary so
 *   sidebar state survives route transitions (`/`, `/t/:threadId`, `/j`).
 * - Passes `onNavigate` into `useLobbyController` so navigation actions close the
 *   mobile drawer automatically without adding wrapper callbacks inside `Sidebar`.
 * - Accepts an optional `lobbyGateway` prop to enable clean dependency injection
 *   in Chromium browser tests without module mocking or a premature DI provider.
 */

import { Menu, X } from "lucide-react";
import { useState } from "react";
import { Outlet } from "react-router";
import { Button } from "@/components/ui/button";
import type { LobbyGateway } from "@/features/lobby/contracts";
import { Sidebar } from "@/features/lobby/Sidebar";
import { useLobbyController } from "@/features/lobby/useLobbyController";
import type { Session } from "@/features/login/session";

export interface AppShellProps {
  readonly session: Session;
  readonly onLogout: () => void;
  readonly lobbyGateway?: LobbyGateway;
}

export function AppShell({ session, onLogout, lobbyGateway }: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const lobby = useLobbyController(session.userId, {
    gateway: lobbyGateway,
    onNavigate: () => setMobileNavOpen(false),
  });

  return (
    <div className="flex h-svh flex-col bg-background text-foreground md:flex-row">
      {/* Compact mobile top bar; hidden at md+ where the persistent sidebar is visible. */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b bg-card px-3 md:hidden">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Open threads menu"
          onClick={() => setMobileNavOpen(true)}
        >
          <Menu className="size-4" />
        </Button>
        <span className="text-sm font-semibold tracking-tight">
          Multiplayer AI
        </span>
      </header>

      {/* Persistent desktop sidebar */}
      <div className="hidden h-full md:block">
        <Sidebar
          controller={lobby}
          username={session.username}
          onLogout={onLogout}
        />
      </div>

      {/* Conditional mobile drawer — mounted only when open to avoid duplicate landmarks in the DOM. */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="relative z-10 flex h-full">
            <Sidebar
              controller={lobby}
              username={session.username}
              onLogout={onLogout}
            />
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label="Close threads menu"
              className="m-2"
              onClick={() => setMobileNavOpen(false)}
            >
              <X className="size-4" />
            </Button>
          </div>
          <button
            type="button"
            aria-label="Close threads menu backdrop"
            className="fixed inset-0 bg-foreground/20 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
}
