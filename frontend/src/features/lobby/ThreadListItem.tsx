/**
 * Presentation layer — single thread row in the Lobby sidebar with a Gemini-style
 * three-dot action menu (hover/focus reveal on desktop, always visible on mobile).
 *
 * Keeps the select action and menu trigger as sibling `<button>` elements (never nested)
 * so keyboard navigation, ARIA semantics, and touch targets remain clean.
 */

import { MessageSquare, MoreVertical, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ThreadId } from "@/domain/thread";
import { cn } from "@/lib/utils";
import type { ThreadSummaryViewModel } from "./contracts";

export interface ThreadListItemProps {
  readonly thread: ThreadSummaryViewModel;
  readonly onSelect: (threadId: ThreadId) => void;
  readonly onRename: (threadId: ThreadId) => void;
}

export function ThreadListItem({
  thread,
  onSelect,
  onRename,
}: ThreadListItemProps) {
  return (
    <li
      className={cn(
        "group flex items-center gap-1 rounded-md transition-colors",
        thread.isActive
          ? "bg-accent font-medium text-accent-foreground"
          : "text-foreground/80 hover:bg-accent/60 hover:text-accent-foreground",
      )}
    >
      <button
        type="button"
        // `aria-current="page"` exposes active-route state semantically to
        // assistive tech and Playwright role/attribute assertions.
        aria-current={thread.isActive ? "page" : undefined}
        onClick={() => onSelect(thread.id)}
        className="flex min-w-0 flex-1 items-center gap-2 py-2 pr-1 pl-2.5 text-left text-sm"
      >
        <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{thread.title}</span>
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Thread options for ${thread.title}`}
            title="More options"
            className="mr-1 size-7 shrink-0 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onRename(thread.id)}>
            <Pencil className="size-4" />
            <span>Rename</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
