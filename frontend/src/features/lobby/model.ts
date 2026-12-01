/**
 * Pure domain selectors for the Lobby feature (zero React or DOM imports).
 *
 * Keeps thread summary projection, discriminated async state mapping, and
 * user-facing error copy deterministic and unit-testable without mounting React.
 */

import { ApiError } from "@/api/client";
import type { AsyncRequestStatus, Thread, ThreadId } from "@/domain/thread";
import type {
  CreateThreadState,
  LobbyLoadState,
  LobbySelectors,
  ThreadSummaryViewModel,
} from "./contracts";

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

export function selectThreadSummaries(
  threads: ReadonlyArray<Thread>,
  activeThreadId: ThreadId | null,
): ReadonlyArray<ThreadSummaryViewModel> {
  return threads.map((thread) => ({
    id: thread.id,
    title: thread.title,
    updatedAt: thread.updatedAt,
    isActive: thread.id === activeThreadId,
  }));
}

export function selectLobbyLoadState(
  status: AsyncRequestStatus,
): LobbyLoadState {
  if (status.isPending) {
    return { status: "loading" };
  }

  if (status.isError) {
    return {
      status: "error",
      message: formatLobbyError(
        status.error,
        "Could not load your threads. Try again.",
      ),
    };
  }

  return { status: "ready" };
}

export function selectCreateThreadState(
  status: AsyncRequestStatus,
): CreateThreadState {
  if (status.isPending) {
    return { status: "creating" };
  }

  if (status.isError) {
    return {
      status: "failed",
      message: formatLobbyError(
        status.error,
        "Could not create thread. Try again.",
      ),
    };
  }

  return { status: "idle" };
}

// Compile-time guard: fails `tsc` if any selector drifts from `LobbySelectors` in contracts.ts.
const _contractCheck: LobbySelectors = {
  selectThreadSummaries,
  selectLobbyLoadState,
  selectCreateThreadState,
};
void _contractCheck;
