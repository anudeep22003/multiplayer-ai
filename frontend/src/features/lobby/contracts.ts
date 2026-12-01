/**
 * Single source of truth for the Lobby feature contract.
 *
 * Open this file to see every gateway method, selector signature, read model,
 * capability flag, and command exposed by the Lobby feature:
 * - Dumb UI (`Sidebar`, `CreateThreadForm`) depends ONLY on `LobbyController`
 *   and view models—never on Axios, TanStack Query, or react-router.
 * - Pure selectors (`model.ts`) conform to `LobbySelectors` via a compile-time guard.
 * - Orchestration (`useLobbyController.ts`) implements `LobbyController` against
 *   `LobbyGateway` (injectable for tests).
 */

import type {
  AsyncRequestStatus,
  InviteToken,
  Thread,
  ThreadId,
} from "@/domain/thread";

export interface LobbyGateway {
  listThreads(abortSignal?: AbortSignal): Promise<ReadonlyArray<Thread>>;
  createThread(title?: string): Promise<Thread>;
}

export interface ThreadSummaryViewModel {
  readonly id: ThreadId;
  readonly title: string;
  readonly updatedAt: string;
  readonly isActive: boolean;
}

/** Active thread metadata exposed for the workspace header (title + share token). */
export interface ActiveThreadViewModel {
  readonly id: ThreadId;
  readonly title: string;
  readonly inviteToken: InviteToken;
}

export type LobbyLoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready" }
  | { readonly status: "error"; readonly message: string };

export type CreateThreadState =
  | { readonly status: "idle" }
  | { readonly status: "creating" }
  | { readonly status: "failed"; readonly message: string };

/** Pure derivation functions implemented in `model.ts` and checked at compile time. */
export interface LobbySelectors {
  selectThreadSummaries(
    threads: ReadonlyArray<Thread>,
    activeThreadId: ThreadId | null,
  ): ReadonlyArray<ThreadSummaryViewModel>;
  selectLobbyLoadState(status: AsyncRequestStatus): LobbyLoadState;
  selectCreateThreadState(status: AsyncRequestStatus): CreateThreadState;
}

export interface LobbyController {
  // --- READ ENDPOINTS (Derived View State) ---
  readonly threads: ReadonlyArray<ThreadSummaryViewModel>;
  readonly activeThreadId: ThreadId | null;
  readonly activeThread: ActiveThreadViewModel | null;
  readonly loadState: LobbyLoadState;
  readonly createState: CreateThreadState;

  // Explicit UI capability flags (Derived from state — UI never guesses)
  readonly canCreateThread: boolean;
  readonly isEmpty: boolean;

  // --- WRITE ENDPOINTS (User Intents / Commands) ---
  selectThread(threadId: ThreadId): void;
  /** Resolves `true` on success so forms clear drafts without a useEffect. */
  createThread(title?: string): Promise<boolean>;
  openJoinThread(): void;
  retryLoadThreads(): void;
  clearCreateError(): void;
}
