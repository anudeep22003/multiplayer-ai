/**
 * Preserves same-origin deep links (`/?jt=<token>`, `/t/:threadId`) across
 * full-page OAuth redirects to `window.location.origin`.
 */

const RETURN_TO_STORAGE_KEY = "multiplayer-ai:auth:returnTo";

export type KeyValueStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

function isSafeRelativePath(value: string): boolean {
  return value.startsWith("/") && !value.startsWith("//");
}

function getBrowserSessionStorage(): KeyValueStorage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Stores a validated same-origin relative path (`/`-prefixed, never protocol-relative `//`). */
export function saveReturnTo(
  pathAndSearch: string,
  storage: KeyValueStorage | null = getBrowserSessionStorage(),
): void {
  if (!storage) {
    return;
  }

  const trimmed = pathAndSearch.trim();
  if (!isSafeRelativePath(trimmed) || trimmed === "/") {
    storage.removeItem(RETURN_TO_STORAGE_KEY);
    return;
  }

  storage.setItem(RETURN_TO_STORAGE_KEY, trimmed);
}

/** Reads and clears the stored path once after login; returns `null` if absent or unsafe. */
export function consumeReturnTo(
  storage: KeyValueStorage | null = getBrowserSessionStorage(),
): string | null {
  if (!storage) {
    return null;
  }

  const stored = storage.getItem(RETURN_TO_STORAGE_KEY);
  storage.removeItem(RETURN_TO_STORAGE_KEY);

  if (!stored || !isSafeRelativePath(stored)) {
    return null;
  }

  return stored;
}
