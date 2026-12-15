/**
 * Lobby feature data boundary — Zod validation, REST gateway, query keys, and
 * pure cache projection helpers.
 *
 * Matches backend Go handlers in `backend/internal/handlers/threads/handler.go`:
 * - GET   /threads      -> 200 { threads: Thread[] } (ordered by updatedAt DESC)
 * - POST  /threads      -> 201 Thread                ({ title?: string })
 * - PATCH /threads/{id} -> 200 Thread                ({ title: string })
 */

import axios from "axios";
import { z } from "zod";
import { ApiError, api, toApiError } from "@/api/client";
import {
  parseThread,
  type Thread,
  type ThreadId,
  ThreadSchema,
  type UserId,
} from "@/domain/thread";
import type { LobbyGateway } from "./contracts";

const THREADS_ROUTE = "/threads";

export const ListThreadsResponseSchema = z.object({
  threads: z.array(ThreadSchema),
});

/** Centralized TanStack Query keys scoped by userId to prevent cross-user cache leaks. */
export const lobbyQueryKeys = {
  all: ["threads"] as const,
  list: (userId: UserId) => ["threads", "list", userId] as const,
};

/** Validates a raw payload as `{ threads: Thread[] }`; throws `ApiError("invalid_response")` on mismatch. */
export function parseThreadList(data: unknown): ReadonlyArray<Thread> {
  const parsed = ListThreadsResponseSchema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(
      "invalid_response",
      "The threads service returned an invalid thread list.",
    );
  }

  return parsed.data.threads;
}

function compareThreadsDesc(a: Thread, b: Thread): number {
  // Compare epoch millis rather than raw strings so RFC3339 timestamps with different
  // fractional-second precision (e.g. `.5Z` vs `.500000Z`) still sort accurately.
  const timeA = Date.parse(a.updatedAt);
  const timeB = Date.parse(b.updatedAt);

  if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
    return timeB - timeA;
  }

  if (a.updatedAt !== b.updatedAt) {
    return b.updatedAt.localeCompare(a.updatedAt);
  }

  // Deterministic tie-breaker when two threads share the same timestamp.
  return a.id.localeCompare(b.id);
}

/**
 * Pure TanStack Query cache projection: returns a new array with `incoming` inserted
 * or replacing an existing record with the same `id`, sorted by `updatedAt DESC`.
 * Returning a new array reference ensures TanStack Query notifies subscribers.
 */
export function upsertThreadInList(
  existing: ReadonlyArray<Thread> | undefined,
  incoming: Thread,
): ReadonlyArray<Thread> {
  const withoutIncoming = (existing ?? []).filter(
    (thread) => thread.id !== incoming.id,
  );

  return [incoming, ...withoutIncoming].sort(compareThreadsDesc);
}

/**
 * Pure TanStack Query cache projection: updates `threadId`'s `updatedAt` timestamp
 * and re-sorts the sidebar list descending so active threads float to the top
 * without refetching GET /threads.
 */
export function bumpThreadActivity(
  existing: ReadonlyArray<Thread> | undefined,
  threadId: ThreadId,
  updatedAt: string,
): ReadonlyArray<Thread> | undefined {
  if (!existing) {
    return existing;
  }

  const target = existing.find((thread) => thread.id === threadId);
  if (!target) {
    return existing;
  }

  return upsertThreadInList(existing, { ...target, updatedAt });
}

/**
 * Pure TanStack Query cache projection: updates `threadId`'s `title` in place
 * without modifying `updatedAt` or changing the sidebar's sort order.
 */
export function renameThreadInList(
  existing: ReadonlyArray<Thread> | undefined,
  threadId: ThreadId,
  title: string,
): ReadonlyArray<Thread> | undefined {
  if (!existing) {
    return existing;
  }

  let changed = false;
  const next = existing.map((thread) => {
    if (thread.id !== threadId || thread.title === title) {
      return thread;
    }

    changed = true;
    return { ...thread, title };
  });

  return changed ? next : existing;
}

/** Production HTTP implementation of `LobbyGateway` backed by `src/api/client.ts`. */
export const lobbyApi: LobbyGateway = {
  async listThreads(abortSignal?: AbortSignal): Promise<ReadonlyArray<Thread>> {
    try {
      // Forward TanStack Query's AbortSignal so unmounted/superseded fetches cancel cleanly.
      const { data } = await api.get<unknown>(THREADS_ROUTE, {
        signal: abortSignal,
      });
      return parseThreadList(data);
    } catch (cause) {
      // Re-throw cancellations untouched so TanStack Query treats them as aborted, not failed.
      if (axios.isCancel(cause)) {
        throw cause;
      }

      throw toApiError(cause, "Could not load your threads.");
    }
  },

  async createThread(title?: string): Promise<Thread> {
    const trimmedTitle = title?.trim();
    const payload = trimmedTitle ? { title: trimmedTitle } : {};

    try {
      const { data } = await api.post<unknown>(THREADS_ROUTE, payload);
      return parseThread(data);
    } catch (cause) {
      throw toApiError(cause, "Could not create thread.");
    }
  },

  async renameThread(threadId: ThreadId, title: string): Promise<Thread> {
    try {
      const { data } = await api.patch<unknown>(
        `${THREADS_ROUTE}/${encodeURIComponent(threadId)}`,
        { title: title.trim() },
      );
      return parseThread(data);
    } catch (cause) {
      throw toApiError(cause, "Could not rename thread.");
    }
  },
};
