/**
 * Pure domain selectors for the Join & Share feature (zero React or DOM imports).
 *
 * Validates raw invite tokens on the client before submitting to POST /threads/join,
 * maps server errors into user-facing copy, and constructs canonical share links.
 */

import { ApiError } from "@/api/client";
import type { AsyncRequestStatus, InviteToken } from "@/domain/thread";
import {
  JOIN_TOKEN_PARAM,
  type JoinSelectors,
  type JoinSubmitState,
  type TokenValidationState,
} from "./contracts";

// Backend generates 16 random bytes encoded via base64.RawURLEncoding (22 URL-safe chars).
// Enforce URL-safe token characters only so pasted URLs, spaces, or punctuation fail fast.
const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export function validateInviteToken(rawInput: string): TokenValidationState {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { status: "empty" };
  }

  if (!INVITE_TOKEN_PATTERN.test(trimmed)) {
    return {
      status: "invalid",
      message: "Invalid invite token.",
    };
  }

  return { status: "valid", token: trimmed };
}

function formatJoinError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "not_found":
        return "Thread not found. Check the invite token and try again.";
      case "invalid_input":
        return "Invalid invite token.";
      case "network":
        return "Could not reach the server. Check your connection and try again.";
      case "unauthorized":
        return "Your session expired. Log in again to continue.";
      case "invalid_response":
        return error.message;
      default:
        return "Could not join thread. Try again.";
    }
  }

  return "Could not join thread. Try again.";
}

export function selectJoinSubmitState(
  status: AsyncRequestStatus,
): JoinSubmitState {
  if (status.isPending) {
    return { status: "joining" };
  }

  if (status.isError) {
    return {
      status: "failed",
      message: formatJoinError(status.error),
    };
  }

  return { status: "idle" };
}

export function buildShareUrl(
  origin: string,
  inviteToken: InviteToken,
): string {
  const normalizedOrigin = origin.replace(/\/+$/, "");
  return `${normalizedOrigin}/?${JOIN_TOKEN_PARAM}=${encodeURIComponent(inviteToken)}`;
}

// Compile-time guard: fails `tsc` if any selector drifts from `JoinSelectors` in contracts.ts.
const _contractCheck: JoinSelectors = {
  validateInviteToken,
  selectJoinSubmitState,
  buildShareUrl,
};
void _contractCheck;
