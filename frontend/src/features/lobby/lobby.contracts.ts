/**
 * Single source of truth for the Lobby feature contract (Slice 1).
 *
 * Open this file to see every domain type, gateway method, read model,
 * derived capability flag, and command exposed by the Lobby feature:
 * - Dumb UI (`LobbySidebar`, `CreateThreadForm`) depends ONLY on `LobbyController`
 *   and view models—never on Axios, TanStack Query, or react-router.
 * - Orchestration (`useLobbyController`) implements `LobbyController` against
 *   `LobbyGateway` (injectable for tests without module mocking).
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

export interface LobbyController {
  // --- READ ENDPOINTS (Selectors / Derived State) ---
  readonly threads: ReadonlyArray<ThreadSummaryViewModel>;
  readonly activeThreadId: ThreadId | null;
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
