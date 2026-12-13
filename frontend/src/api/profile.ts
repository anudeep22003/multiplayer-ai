/**
 * REST boundary for the canonical user profile (`GET /me`, `PUT /me`).
 */

import { z } from "zod";
import { ApiError, api, toApiError } from "@/api/client";
import type { Session } from "@/auth/contracts";

export const ProfileSchema = z.object({
  userId: z.string().min(1),
  username: z.string().min(1),
});

export interface ProfileGateway {
  /** Calls `GET /me`. Returns `Session` on 200, or `null` when the backend returns 404 (onboarding required). */
  getProfile(): Promise<Session | null>;
  /** Calls `PUT /me` with `{ username }` to provision or update the canonical user profile. */
  saveProfile(username: string): Promise<Session>;
}

/** Validates a raw payload as a `Session`; throws `ApiError("invalid_response")` on mismatch. */
export function parseProfile(data: unknown): Session {
  const parsed = ProfileSchema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(
      "invalid_response",
      "The profile service returned an invalid response.",
    );
  }

  return parsed.data;
}

export const profileApi: ProfileGateway = {
  async getProfile(): Promise<Session | null> {
    try {
      const { data } = await api.get<unknown>("/me");
      return parseProfile(data);
    } catch (cause) {
      const err = toApiError(cause, "Could not load your profile.");
      if (err.code === "not_found") {
        return null;
      }

      throw err;
    }
  },

  async saveProfile(username: string): Promise<Session> {
    try {
      const { data } = await api.put<unknown>("/me", { username });
      return parseProfile(data);
    } catch (cause) {
      throw toApiError(cause, "Could not save your username.");
    }
  },
};
