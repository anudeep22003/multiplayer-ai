/**
 * Single source of truth for the Lobby feature contract (Slice 1).
 *
 * Open this file to see every domain type, gateway method, read model,
 * derived capability flag, and command exposed by the Lobby feature:
 * - Dumb UI (`LobbySidebar`, `CreateThreadForm`) depends ONLY on `LobbyController`
 *   and view models—never on Axios, TanStack Query, or react-router.
 * - Pure projection (`deriveLobbyViewState` in `lobby.model.ts`) returns
 *   `LobbyViewState`, enforcing compile-time conformance automatically.
 * - Orchestration (`useLobbyController`) combines `LobbyViewState` with
 *   `LobbyCommands` against `LobbyGateway` (injectable for tests).
 */

export type ThreadId = string;
export type UserId = string;
export type InviteToken = string;

export interface Thread {
  readonly id: ThreadId;
  readonly title: string;
  readonly inviteToken: InviteToken;
  readonly createdBy: UserId;
  readonly createdAt: string; // ISO-8601
  readonly updatedAt: string; // ISO-8601
}

export interface LobbyGateway {
  // COMMENT: signal had me a bit lost, can you name it abortSignal so it is explicit for a noob like me
  listThreads(signal?: AbortSignal): Promise<ReadonlyArray<Thread>>;
  createThread(title?: string): Promise<Thread>;
}

export interface ThreadSummaryViewModel {
  readonly id: ThreadId;
  readonly title: string;
  readonly updatedAt: string;
  readonly isActive: boolean;
}

export type LobbyLoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready" }
  | { readonly status: "error"; readonly message: string };

export type CreateThreadState =
  | { readonly status: "idle" }
  | { readonly status: "creating" }
  | { readonly status: "failed"; readonly message: string };

/** Derived read-only view model & capability flags produced by `deriveLobbyViewState`. */
export interface LobbyViewState {
  readonly threads: ReadonlyArray<ThreadSummaryViewModel>;
  readonly activeThreadId: ThreadId | null;
  readonly loadState: LobbyLoadState;
  readonly createState: CreateThreadState;

  // Explicit UI capability flags (Derived from state — UI never guesses)
  readonly canCreateThread: boolean;
  readonly isEmpty: boolean;
}

/** Semantic user intents / commands exposed by `useLobbyController`. */
export interface LobbyCommands {
  selectThread(threadId: ThreadId): void;
  /** Resolves `true` on success so forms clear drafts without a useEffect. */
  createThread(title?: string): Promise<boolean>;
  openJoinThread(): void;
  retryLoadThreads(): void;
  clearCreateError(): void;
}

export type LobbyController = LobbyViewState & LobbyCommands;
