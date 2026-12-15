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
  renameThread(threadId: ThreadId, title: string): Promise<Thread>;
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

/** Target thread currently open in the Rename Thread modal. */
export interface RenameTarget {
  readonly id: ThreadId;
  readonly title: string;
}

export type LobbyLoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready" }
  | { readonly status: "error"; readonly message: string };

export type CreateThreadState =
  | { readonly status: "idle" }
  | { readonly status: "creating" }
  | { readonly status: "failed"; readonly message: string };

export type RenameThreadState =
  | { readonly status: "idle" }
  | { readonly status: "renaming" }
  | { readonly status: "failed"; readonly message: string };

export type TitleValidationResult =
  | { readonly status: "valid"; readonly trimmed: string }
  | {
      readonly status: "invalid";
      readonly reason: "empty" | "too_long";
      readonly message: string;
    };

/** Pure derivation functions implemented in `model.ts` and checked at compile time. */
export interface LobbySelectors {
  selectThreadSummaries(
    threads: ReadonlyArray<Thread>,
    activeThreadId: ThreadId | null,
  ): ReadonlyArray<ThreadSummaryViewModel>;
  selectLobbyLoadState(status: AsyncRequestStatus): LobbyLoadState;
  selectCreateThreadState(status: AsyncRequestStatus): CreateThreadState;
  selectRenameThreadState(status: AsyncRequestStatus): RenameThreadState;
  validateThreadTitle(raw: string): TitleValidationResult;
}

export interface LobbyController {
  // --- READ ENDPOINTS (Derived View State) ---
  readonly threads: ReadonlyArray<ThreadSummaryViewModel>;
  readonly activeThreadId: ThreadId | null;
  readonly activeThread: ActiveThreadViewModel | null;
  readonly loadState: LobbyLoadState;
  readonly createState: CreateThreadState;
  readonly renameTarget: RenameTarget | null;
  readonly renameState: RenameThreadState;

  // Explicit UI capability flags (Derived from state — UI never guesses)
  readonly canCreateThread: boolean;
  readonly isEmpty: boolean;

  // --- WRITE ENDPOINTS (User Intents / Commands) ---
  selectThread(threadId: ThreadId): void;
  /** Resolves `true` on success so forms clear drafts without a useEffect. */
  createThread(title?: string): Promise<boolean>;
  openRenameModal(threadId: ThreadId): void;
  closeRenameModal(): void;
  /** Resolves `true` on success; `false` preserves draft and shows error in modal. */
  renameThread(title: string): Promise<boolean>;
  retryLoadThreads(): void;
  clearCreateError(): void;
  clearRenameError(): void;
}
