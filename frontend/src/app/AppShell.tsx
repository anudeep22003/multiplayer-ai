/**
 * Authenticated Workspace Shell layout (`/` parent route).
 *
 * Abstraction purpose:
 * - Hosts the persistent Lobby sidebar, unified `WorkspaceHeader` (`Join` + `Share`),
 *   and `JoinModal` at the layout boundary so they persist across route switches.
 * - Exposes `{ openJoinModal }` via React Router `<Outlet context>` so child routes
 *   (e.g. a 403 room view) can open the Join modal without prop drilling or new context.
 * - Accepts optional gateway/clipboard overrides for clean browser testing.
 */

import { X } from "lucide-react";
import { useState } from "react";
import { Outlet } from "react-router";
import type { Session } from "@/auth/contracts";
import { Button } from "@/components/ui/button";
import type { JoinGateway } from "@/features/join/contracts";
import { JoinModal } from "@/features/join/JoinModal";
import { useJoinController } from "@/features/join/useJoinController";
import type { LobbyGateway } from "@/features/lobby/contracts";
import { RenameThreadModal } from "@/features/lobby/RenameThreadModal";
import { Sidebar } from "@/features/lobby/Sidebar";
import { useLobbyController } from "@/features/lobby/useLobbyController";
import { AboutDialog } from "./AboutDialog";
import { useSidebarPreference } from "./useSidebarPreference";
import { WorkspaceHeader } from "./WorkspaceHeader";

export interface WorkspaceOutletContext {
  readonly openJoinModal: () => void;
}

export interface AppShellProps {
  readonly session: Session;
  readonly onLogout: () => void;
  readonly lobbyGateway?: LobbyGateway;
  readonly joinGateway?: JoinGateway;
  readonly writeClipboard?: (text: string) => Promise<void>;
}

export function AppShell({
  session,
  onLogout,
  lobbyGateway,
  joinGateway,
  writeClipboard,
}: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const {
    isDesktopOpen: isDesktopSidebarOpen,
    toggleDesktop: toggleDesktopSidebar,
  } = useSidebarPreference();

  const lobby = useLobbyController(session.userId, {
    gateway: lobbyGateway,
    onNavigate: () => setMobileNavOpen(false),
  });
  const join = useJoinController({ gateway: joinGateway });

  const outletContext: WorkspaceOutletContext = {
    openJoinModal: join.open,
  };

  return (
    <div className="flex h-svh flex-col bg-background text-foreground md:flex-row">
      {/* Persistent collapsible desktop sidebar */}
      {isDesktopSidebarOpen && (
        <div className="hidden h-full md:block">
          <Sidebar
            controller={lobby}
            username={session.username}
            onLogout={onLogout}
          />
        </div>
      )}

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

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <WorkspaceHeader
          activeThread={lobby.activeThread}
          isDesktopSidebarOpen={isDesktopSidebarOpen}
          onToggleDesktopSidebar={toggleDesktopSidebar}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onOpenJoin={join.open}
          onOpenAbout={() => setAboutOpen(true)}
          writeClipboard={writeClipboard}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <Outlet context={outletContext} />
        </main>
      </div>

      <JoinModal controller={join} />
      <RenameThreadModal controller={lobby} />
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}
