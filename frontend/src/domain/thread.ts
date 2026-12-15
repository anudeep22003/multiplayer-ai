/**
 * Shared Thread core domain entity and boundary parser.
 *
 * Abstraction purpose:
 * - Promoted from `features/lobby/` once Lobby, Join, and Room all depend on
 *   `Thread` and `AsyncRequestStatus` (Rule of Three), keeping sibling features
 *   independent with zero cross-feature imports.
 */

import { z } from "zod";
import { ApiError } from "@/api/client";

export type ThreadId = string;
export type UserId = string;
export type InviteToken = string;
export type AIStatus = "idle" | "generating";

/** Matches backend `threads.MaxThreadTitleLength`. */
export const MAX_THREAD_TITLE_LENGTH = 120;

export interface Thread {
  readonly id: ThreadId;
  readonly title: string;
  readonly inviteToken: InviteToken;
  readonly createdBy: UserId;
  readonly aiStatus: AIStatus;
  readonly createdAt: string; // ISO-8601
  readonly updatedAt: string; // ISO-8601
}

/** Minimal async request status slice (e.g. from TanStack Query `useQuery`/`useMutation`). */
export interface AsyncRequestStatus {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
}

export const ThreadSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  inviteToken: z.string().min(1),
  createdBy: z.string().min(1),
  aiStatus: z.enum(["idle", "generating"]),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

/** Validates a raw payload as a `Thread`; throws `ApiError("invalid_response")` on mismatch. */
export function parseThread(data: unknown): Thread {
  const parsed = ThreadSchema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(
      "invalid_response",
      "The threads service returned an invalid thread response.",
    );
  }

  return parsed.data;
}
