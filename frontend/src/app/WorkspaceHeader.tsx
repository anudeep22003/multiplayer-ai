/**
 * Unified top workspace header bar rendered across both desktop and mobile viewports.
 *
 * Hosts the mobile sidebar menu trigger, active thread title, and top-right
 * `Join` + `Share` actions in one consistent row (preventing stacked headers on mobile).
 */

import {
  CircleHelp,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  UserPlus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ShareButton } from "@/features/join/ShareButton";
import type { ActiveThreadViewModel } from "@/features/lobby/contracts";

export interface WorkspaceHeaderProps {
  readonly activeThread: ActiveThreadViewModel | null;
  readonly isDesktopSidebarOpen: boolean;
  readonly onToggleDesktopSidebar: () => void;
  readonly onOpenMobileNav: () => void;
  readonly onOpenJoin: () => void;
  readonly onOpenAbout: () => void;
  readonly writeClipboard?: (text: string) => Promise<void>;
}

export function WorkspaceHeader({
  activeThread,
  isDesktopSidebarOpen,
  onToggleDesktopSidebar,
  onOpenMobileNav,
  onOpenJoin,
  onOpenAbout,
  writeClipboard,
}: WorkspaceHeaderProps) {
  const desktopToggleLabel = isDesktopSidebarOpen
    ? "Hide sidebar"
    : "Show sidebar";

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b bg-card px-3 text-card-foreground md:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Open threads menu"
          className="md:hidden"
          onClick={onOpenMobileNav}
        >
          <Menu className="size-4" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={desktopToggleLabel}
          aria-expanded={isDesktopSidebarOpen}
          title={desktopToggleLabel}
          className="hidden md:inline-flex"
          onClick={onToggleDesktopSidebar}
        >
          {isDesktopSidebarOpen ? (
            <PanelLeftClose className="size-4" />
          ) : (
            <PanelLeftOpen className="size-4" />
          )}
        </Button>

        <h2 className="truncate text-sm font-semibold tracking-tight">
          {activeThread ? activeThread.title : "Multiplayer AI"}
        </h2>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onOpenJoin}>
          <UserPlus className="size-3.5" />
          <span>Join</span>
        </Button>

        {activeThread && (
          // Key on `inviteToken` so switching threads resets "Copied" feedback cleanly without useEffect.
          <ShareButton
            key={activeThread.inviteToken}
            inviteToken={activeThread.inviteToken}
            writeClipboard={writeClipboard}
          />
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="About Multiplayer AI"
          title="About Multiplayer AI"
          onClick={onOpenAbout}
        >
          <CircleHelp className="size-4" />
        </Button>
      </div>
    </header>
  );
}
