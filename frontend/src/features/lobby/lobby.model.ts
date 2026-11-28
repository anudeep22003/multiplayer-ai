/**
 * Pure domain projection for the Lobby feature (zero React or DOM imports).
 *
 * Abstraction purpose:
 * - Implements `UI_State = f(RawInputs)` through a single entry point,
 *   `deriveLobbyViewState`, returning the `LobbyViewState` contract directly.
 * - Keeps UI state mapping, capability flags, and error copy deterministic and
 *   unit-testable without mounting React components.
 * - Internal helpers stay unexported so the contract remains minimal.
 */

import { ApiError } from "@/api/client";
import type {
  CreateThreadState,
  LobbyLoadState,
  LobbyViewState,
  Thread,
  ThreadId,
} from "./lobby.contracts";

/**
 * Minimal slice of a TanStack Query `useQuery` or `useMutation` result needed to
 * derive discriminated UI states without coupling this pure module to React Query.
 */
// COMMENT: this name is quitre opaque, what does snapshot mean. It should be something like AsyncRaquestStatus, thats the most descriptive name for what it is
export interface AsyncRequestSnapshot {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
}

// COMMENT: To be honest the indirection that is coming from the LobbyViewState interface being on the contract and doing this jumping through hoop to get type check on it feels over abstracted. I cant hold it in my mind because I guess i cant explain its existence, the what it is and the why it is. I think the simplest that we were going for where you define the functions here and then do a type check on it by coasting it into an object seems like the easiest for my brain to follow and still get the benefit out of it
export interface LobbyModelInput {
  readonly threads: ReadonlyArray<Thread>;
  readonly activeThreadId: ThreadId | null;
  readonly listRequest: AsyncRequestSnapshot;
  readonly createRequest: AsyncRequestSnapshot;
}

function formatLobbyError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "network":
        return "Could not reach the server. Check your connection and try again.";
      case "unauthorized":
        return "Your session expired. Log in again to continue.";
      case "invalid_response":
        return error.message;
      default:
        return fallback;
    }
  }

  return fallback;
}

function deriveLoadState(listRequest: AsyncRequestSnapshot): LobbyLoadState {
  if (listRequest.isPending) {
    return { status: "loading" };
  }

  if (listRequest.isError) {
    return {
      status: "error",
      message: formatLobbyError(
        listRequest.error,
        "Could not load your threads. Try again.",
      ),
    };
  }

  return { status: "ready" };
}

function deriveCreateState(
  createRequest: AsyncRequestSnapshot,
): CreateThreadState {
  if (createRequest.isPending) {
    return { status: "creating" };
  }

  if (createRequest.isError) {
    return {
      status: "failed",
      message: formatLobbyError(
        createRequest.error,
        "Could not create thread. Try again.",
      ),
    };
  }

  return { status: "idle" };
}

/**
 * Projects raw query/mutation snapshots and URL `activeThreadId` into the full
 * `LobbyViewState` (thread summaries, load/create states, and capability flags).
 */
// COMMENT: Same as above, finding it hard to hold this in my mental model, need to simplify and remove a layer of indirection, it isnt justified. 
export function deriveLobbyViewState(input: LobbyModelInput): LobbyViewState {
  const loadState = deriveLoadState(input.listRequest);
  const createState = deriveCreateState(input.createRequest);

  const threads = input.threads.map((thread) => ({
    id: thread.id,
    title: thread.title,
    updatedAt: thread.updatedAt,
    isActive: thread.id === input.activeThreadId,
  }));

  return {
    threads,
    activeThreadId: input.activeThreadId,
    loadState,
    createState,
    canCreateThread: createState.status !== "creating",
    isEmpty: loadState.status === "ready" && threads.length === 0,
  };
}
