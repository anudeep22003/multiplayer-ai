/**
 * Presentation layer — persistent Lobby Sidebar layout component.
 *
 * Responsibilities:
 * - Consume `LobbyController` + session footer props (`username`, `onLogout`).
 * - Render header, `<CreateThreadForm />`, and "Join thread" button (`controller.openJoinThread`).
 * - Handle all `controller.loadState` branches explicitly: loading, error + retry,
 *   empty (`controller.isEmpty`), and thread list with `aria-current="page"` on active thread.
 * - Render footer with `username`, `<ModeToggle />`, and Log out button.
 * - Zero API, TanStack Query, or react-router imports.
 */

import type { LobbyController } from "./lobby.contracts";

export interface LobbySidebarProps {
  readonly controller: LobbyController;
  readonly username: string;
  readonly onLogout: () => void;
  readonly onNavigate?: () => void;
}

export function LobbySidebar({ username }: LobbySidebarProps) {
  // TODO(phase-2): Render header, CreateThreadForm, Join button, explicit loadState
  // thread list, and footer (username + ModeToggle + Log out).
  return (
    <aside
      aria-label="Threads lobby"
      className="flex h-full w-72 flex-col border-r bg-card p-4 text-card-foreground"
    >
      <p className="text-sm font-medium">LobbySidebar scaffold ({username})</p>
    </aside>
  );
}
