/**
 * Pure domain selectors for the Lobby feature (zero React or DOM imports).
 *
 * Responsibilities:
 * - Project server `Thread` records + URL `activeThreadId` into sidebar view models.
 * - Map TanStack Query `useQuery` / `useMutation` snapshots into explicit
 *   discriminated unions (`LobbyLoadState`, `CreateThreadState`).
 * - Derive UI capability flags (`canCreateThread`, `isEmpty`) so JSX never
 *   combines booleans.
 * - Format boundary errors into concise user-facing copy.
 */

import type {
  CreateThreadState,
  LobbyLoadState,
  Thread,
  ThreadId,
  ThreadSummaryViewModel,
} from "./lobby.contracts";

export interface QuerySnapshot {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
}

export interface LobbyCapabilities {
  readonly canCreateThread: boolean;
  readonly isEmpty: boolean;
}

/** Projects `Thread` records + URL `activeThreadId` into sidebar row view models. */
export function selectThreadSummaries(
  _threads: ReadonlyArray<Thread>,
  _activeThreadId: ThreadId | null,
): ReadonlyArray<ThreadSummaryViewModel> {
  throw new Error("Not implemented: selectThreadSummaries");
}

/** Maps a TanStack Query `useQuery` snapshot into a discriminated `LobbyLoadState`. */
export function selectLobbyLoadState(_snapshot: QuerySnapshot): LobbyLoadState {
  throw new Error("Not implemented: selectLobbyLoadState");
}

/** Maps a TanStack Query `useMutation` snapshot into a discriminated `CreateThreadState`. */
export function selectCreateThreadState(
  _snapshot: QuerySnapshot,
): CreateThreadState {
  throw new Error("Not implemented: selectCreateThreadState");
}

/** Derives explicit Lobby UI capability flags from load/create states and list size. */
export function selectLobbyCapabilities(_input: {
  readonly loadState: LobbyLoadState;
  readonly createState: CreateThreadState;
  readonly threadCount: number;
}): LobbyCapabilities {
  throw new Error("Not implemented: selectLobbyCapabilities");
}

/** Translates an `ApiError` or unknown failure into concise user-facing copy. */
export function formatLobbyError(_error: unknown, _fallback: string): string {
  throw new Error("Not implemented: formatLobbyError");
}
