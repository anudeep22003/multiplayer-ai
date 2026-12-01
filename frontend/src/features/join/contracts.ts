/**
 * Single source of truth for the Join & Share invite feature contract (Slice 2).
 *
 * Open this file to see the query param key, emitted event, gateway, pure
 * selectors, and `JoinController` consumed by `JoinModal`.
 */

import type { AsyncRequestStatus, InviteToken, Thread } from "@/domain/thread";

/** Query string parameter carrying an invite token on shared URLs (`/?jt=<token>`). */
export const JOIN_TOKEN_PARAM = "jt";

export type JoinEvent = {
  readonly type: "thread.joined";
  readonly thread: Thread;
};

export interface JoinGateway {
  joinThread(inviteToken: InviteToken): Promise<Thread>;
}

export type TokenValidationState =
  | { readonly status: "empty" }
  | { readonly status: "valid"; readonly token: InviteToken }
  | { readonly status: "invalid"; readonly message: string };

export type JoinSubmitState =
  | { readonly status: "idle" }
  | { readonly status: "joining" }
  | { readonly status: "failed"; readonly message: string };

/** Pure validation/projection functions implemented in `model.ts` and checked at compile time. */
export interface JoinSelectors {
  validateInviteToken(rawInput: string): TokenValidationState;
  selectJoinSubmitState(status: AsyncRequestStatus): JoinSubmitState;
  buildShareUrl(origin: string, inviteToken: InviteToken): string;
}

export interface JoinController {
  // --- READ ENDPOINTS ---
  readonly isOpen: boolean;
  readonly tokenInput: string;
  readonly validation: TokenValidationState;
  readonly submitState: JoinSubmitState;
  readonly canJoin: boolean;

  // --- WRITE ENDPOINTS (Commands) ---
  open(): void;
  close(): void;
  setTokenInput(value: string): void;
  join(): Promise<void>;
}
