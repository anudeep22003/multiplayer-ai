/**
 * Presentation layer — persistent Lobby Sidebar layout component.
 *
 * Consumes only the `LobbyController` contract + session footer props so rendering
 * stays decoupled from TanStack Query, Axios, and react-router.
 */

import { LogOut, MessageSquare, RefreshCw, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModeToggle } from "@/features/theme/mode-toggle";
import { cn } from "@/lib/utils";
import { CreateThreadForm } from "./CreateThreadForm";
import type { LobbyController } from "./contracts";

export interface SidebarProps {
  readonly controller: LobbyController;
  readonly username: string;
  readonly onLogout: () => void;
}

export function Sidebar({ controller, username, onLogout }: SidebarProps) {
  function renderThreadList() {
    if (controller.loadState.status === "loading") {
      return (
        <div role="status" aria-busy="true" className="space-y-2 p-2">
          <p className="text-xs text-muted-foreground">Loading threads…</p>
          <div className="h-8 animate-pulse rounded-md bg-muted" />
          <div className="h-8 animate-pulse rounded-md bg-muted" />
          <div className="h-8 animate-pulse rounded-md bg-muted" />
        </div>
      );
    }

    if (controller.loadState.status === "error") {
      return (
        <div className="space-y-3 p-3">
          <p role="alert" className="text-xs text-destructive">
            {controller.loadState.message}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={controller.retryLoadThreads}
          >
            <RefreshCw className="size-3.5" />
            Retry
          </Button>
        </div>
      );
    }

    if (controller.isEmpty) {
      return (
        <p className="p-3 text-xs text-muted-foreground">
          No threads yet. Create one above or join with an invite.
        </p>
      );
    }

    return (
      <ul className="space-y-1">
        {controller.threads.map((thread) => (
          <li key={thread.id}>
            <button
              type="button"
              // `aria-current="page"` exposes active-route state semantically to
              // assistive tech and Playwright role/attribute assertions.
              aria-current={thread.isActive ? "page" : undefined}
              onClick={() => controller.selectThread(thread.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                thread.isActive
                  ? "bg-accent font-medium text-accent-foreground"
                  : "text-foreground/80 hover:bg-accent/60 hover:text-accent-foreground",
              )}
            >
              <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{thread.title}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <aside
      aria-label="Threads lobby"
      className="flex h-full w-72 shrink-0 flex-col border-r bg-card text-card-foreground"
    >
      <div className="space-y-3 border-b p-4">
        <div className="flex items-center justify-between">
          <h1 className="text-sm font-semibold tracking-tight">
            Multiplayer AI
          </h1>
        </div>

        <CreateThreadForm
          createState={controller.createState}
          canCreate={controller.canCreateThread}
          onCreate={controller.createThread}
          onEdit={controller.clearCreateError}
        />

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full justify-start"
          onClick={controller.openJoinThread}
        >
          <UserPlus className="size-4" />
          Join thread
        </Button>
      </div>

      <nav aria-label="Your threads" className="flex-1 overflow-y-auto p-2">
        {renderThreadList()}
      </nav>

      <footer className="flex items-center justify-between gap-2 border-t p-3">
        <span className="min-w-0 truncate text-sm font-medium">{username}</span>
        <div className="flex shrink-0 items-center gap-1">
          <ModeToggle />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Log out"
            title="Log out"
            onClick={onLogout}
          >
            <LogOut className="size-4" />
          </Button>
        </div>
      </footer>
    </aside>
  );
}
