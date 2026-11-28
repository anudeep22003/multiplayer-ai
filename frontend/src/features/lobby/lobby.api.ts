/**
 * Lobby feature data boundary — Zod validation, REST gateway, query keys, and
 * pure cache projection helper (colocated until shared by another feature).
 *
 * Matches backend Go handlers in `backend/internal/handlers/threads/handler.go`:
 * - GET  /threads -> 200 { threads: Thread[] } (ordered by updatedAt DESC)
 * - POST /threads -> 201 Thread                ({ title?: string })
 */

import { z } from "zod";
import type { LobbyGateway, Thread, UserId } from "./lobby.contracts";

export const ThreadSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  inviteToken: z.string().min(1),
  createdBy: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const ListThreadsResponseSchema = z.object({
  threads: z.array(ThreadSchema),
});

export const lobbyQueryKeys = {
  all: ["threads"] as const,
  list: (userId: UserId) => ["threads", "list", userId] as const,
};

/** Validates a raw payload as a `Thread`; throws `ApiError("invalid_response")` on mismatch. */
export function parseThread(_data: unknown): Thread {
  throw new Error("Not implemented: parseThread");
}

/** Validates a raw payload as `{ threads: Thread[] }`; throws `ApiError("invalid_response")` on mismatch. */
export function parseThreadList(_data: unknown): ReadonlyArray<Thread> {
  throw new Error("Not implemented: parseThreadList");
}

/**
 * Pure TanStack Query cache helper: inserts or replaces `incoming` by `id` and
 * returns threads ordered by `updatedAt DESC` (tie-broken by `id`).
 */
export function upsertThreadInList(
  _existing: ReadonlyArray<Thread> | undefined,
  _incoming: Thread,
): ReadonlyArray<Thread> {
  throw new Error("Not implemented: upsertThreadInList");
}

/** Production HTTP implementation of `LobbyGateway` backed by `src/api/client.ts`. */
export const lobbyApi: LobbyGateway = {
  async listThreads(_signal?: AbortSignal): Promise<ReadonlyArray<Thread>> {
    // TODO(phase-2): GET /threads with AbortSignal, parseThreadList, toApiError.
    throw new Error("Not implemented: lobbyApi.listThreads");
  },

  async createThread(_title?: string): Promise<Thread> {
    // TODO(phase-2): POST /threads with { title } (or {} when blank), parseThread, toApiError.
    throw new Error("Not implemented: lobbyApi.createThread");
  },
};
