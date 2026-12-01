/**
 * Join feature REST boundary.
 *
 * Matches backend Go handler in `backend/internal/handlers/threads/handler.go`:
 * - POST /threads/join -> 200 Thread ({ inviteToken: string })
 *   Returns 400 on empty token, 404 when no thread matches the token.
 */

import { api, toApiError } from "@/api/client";
import { type InviteToken, parseThread, type Thread } from "@/domain/thread";
import type { JoinGateway } from "./contracts";

const JOIN_THREAD_ROUTE = "/threads/join";

/** Production HTTP implementation of `JoinGateway` backed by `src/api/client.ts`. */
export const joinApi: JoinGateway = {
  async joinThread(inviteToken: InviteToken): Promise<Thread> {
    try {
      const { data } = await api.post<unknown>(JOIN_THREAD_ROUTE, {
        inviteToken,
      });
      return parseThread(data);
    } catch (cause) {
      throw toApiError(cause, "Could not join thread.");
    }
  },
};
