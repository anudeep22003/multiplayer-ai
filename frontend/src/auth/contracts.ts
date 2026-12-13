/**
 * Provider-agnostic authentication contracts.
 *
 * Keeps application hooks, UI, and tests completely decoupled from any specific
 * identity provider SDK (Supabase today; Firebase/Clerk/custom tomorrow).
 */

import type { UserId } from "@/domain/thread";

/** Canonical application session returned by `GET /me` and `PUT /me`. */
export interface Session {
  readonly userId: UserId;
  readonly username: string;
}

/** Verified external identity exposed by the active AuthProvider. */
export interface AuthPrincipal {
  readonly accessToken: string;
  readonly suggestedUsername: string;
}

export type AuthProviderEvent =
  | { readonly type: "signed_in"; readonly principal: AuthPrincipal }
  | { readonly type: "signed_out" };

/** Thin provider-swappable auth boundary (implemented by `supabaseAuth.ts`). */
export interface AuthProvider {
  getInitialPrincipal(): Promise<AuthPrincipal | null>;
  getAccessToken(): Promise<string | null>;
  /** Forces a refresh-token exchange, coalescing concurrent calls onto one in-flight request. */
  refreshAccessToken(): Promise<string | null>;
  signInWithGoogle(redirectTo: string): Promise<void>;
  signOut(): Promise<void>;
  subscribe(listener: (event: AuthProviderEvent) => void): () => void;
}
