/**
 * Colocated preference hook for desktop sidebar visibility persisted in `localStorage`.
 *
 * Defaults to open (`true`) when storage is unset, malformed, or unavailable
 * (e.g. restricted browsing contexts).
 */

import { useCallback, useState } from "react";

export const SIDEBAR_STORAGE_KEY = "multiplayer-ai-sidebar-open";

function readStoredSidebarOpen(storageKey: string): boolean {
  if (typeof window === "undefined") {
    return true;
  }

  try {
    const stored = window.localStorage.getItem(storageKey);
    if (stored === "false") {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

export interface SidebarPreference {
  readonly isDesktopOpen: boolean;
  readonly toggleDesktop: () => void;
  readonly setDesktopOpen: (open: boolean) => void;
}

export function useSidebarPreference(
  storageKey = SIDEBAR_STORAGE_KEY,
): SidebarPreference {
  const [isDesktopOpen, setIsDesktopOpen] = useState<boolean>(() =>
    readStoredSidebarOpen(storageKey),
  );

  const setDesktopOpen = useCallback(
    (open: boolean) => {
      try {
        window.localStorage.setItem(storageKey, String(open));
      } catch {
        // Continue updating in-memory state if storage is unavailable.
      }

      setIsDesktopOpen(open);
    },
    [storageKey],
  );

  const toggleDesktop = useCallback(() => {
    setIsDesktopOpen((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem(storageKey, String(next));
      } catch {
        // Continue updating in-memory state if storage is unavailable.
      }
      return next;
    });
  }, [storageKey]);

  return {
    isDesktopOpen,
    toggleDesktop,
    setDesktopOpen,
  };
}
