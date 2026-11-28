/**
 * Authenticated Workspace Shell layout (`/` parent route).
 *
 * Responsibilities:
 * - Call `useLobbyController(session.userId, lobbyGateway)` at the shell level
 *   so Lobby state persists across route transitions (`/`, `/t/:threadId`, `/j`).
 * - Render persistent `<LobbySidebar />` (collapsible drawer on mobile) next to
 *   the active route `<Outlet />`.
 * - Accept optional `lobbyGateway` so browser tests can inject a fake gateway
 *   directly without a heavy provider wrapper.
 */

import { Outlet } from "react-router";
import type { LobbyGateway } from "@/features/lobby/lobby.contracts";
import type { Session } from "@/features/login/session";

export interface AppShellProps {
  readonly session: Session;
  readonly onLogout: () => void;
  readonly lobbyGateway?: LobbyGateway;
}

export function AppShell(_props: AppShellProps) {
  // TODO(phase-2):
  // 1. Instantiate useLobbyController(session.userId, lobbyGateway).
  // 2. Manage local responsive mobile sidebar open/closed state.
  // 3. Render <LobbySidebar /> beside <main><Outlet /></main>.
  return (
    <div className="flex h-svh bg-background text-foreground">
      <main className="flex flex-1 flex-col">
        <Outlet />
      </main>
    </div>
  );
}
