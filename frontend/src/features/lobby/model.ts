/**
 * Pure domain selectors for the Lobby feature (zero React or DOM imports).
 *
 * Keeps thread summary projection, discriminated async state mapping, and
 * user-facing error copy deterministic and unit-testable without mounting React.
 */

import { ApiError } from "@/api/client";
import {
  type AsyncRequestStatus,
  MAX_THREAD_TITLE_LENGTH,
  type Thread,
  type ThreadId,
} from "@/domain/thread";
import type {
  CreateThreadState,
  LobbyLoadState,
  LobbySelectors,
  RenameThreadState,
  ThreadSummaryViewModel,
  TitleValidationResult,
} from "./contracts";

function formatLobbyError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "network":
        return "Could not reach the server. Check your connection and try again.";
      case "unauthorized":
        return "Your session expired. Log in again to continue.";
      case "forbidden":
        return "You don't have permission to modify this thread.";
      case "invalid_input":
        return `Thread title must be between 1 and ${MAX_THREAD_TITLE_LENGTH} characters.`;
      case "invalid_response":
        return error.message;
      default:
        return fallback;
    }
  }

  return fallback;
}

export function validateThreadTitle(raw: string): TitleValidationResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      status: "invalid",
      reason: "empty",
      message: "Thread title cannot be empty.",
    };
  }

  // Count Unicode code points so client validation matches Go's `utf8.RuneCountInString`.
  if (Array.from(trimmed).length > MAX_THREAD_TITLE_LENGTH) {
    return {
      status: "invalid",
      reason: "too_long",
      message: `Thread title must be ${MAX_THREAD_TITLE_LENGTH} characters or fewer.`,
    };
  }

  return { status: "valid", trimmed };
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

export function selectRenameThreadState(
  status: AsyncRequestStatus,
): RenameThreadState {
  if (status.isPending) {
    return { status: "renaming" };
  }

  if (status.isError) {
    return {
      status: "failed",
      message: formatLobbyError(
        status.error,
        "Could not rename thread. Try again.",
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
  selectRenameThreadState,
  validateThreadTitle,
};
void _contractCheck;
