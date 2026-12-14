/**
 * Pure authentication and onboarding state machine (zero React or DOM imports).
 *
 * Models the full session lifecycle (`bootstrapping`, `unauthenticated`, `signingIn`,
 * `needsProfile`, `authenticated`) as a discriminated union with guarded transitions.
 */

import type { Session } from "@/auth/contracts";

export type AuthState =
  | { readonly status: "bootstrapping" }
  | { readonly status: "unauthenticated"; readonly error?: string }
  | { readonly status: "signingIn" }
  | {
      readonly status: "needsProfile";
      readonly suggestedUsername: string;
      readonly submitting: boolean;
      readonly error?: string;
    }
  | { readonly status: "authenticated"; readonly session: Session };

export type AuthAction =
  | { readonly type: "bootstrap.unauthenticated"; readonly error?: string }
  | {
      readonly type: "bootstrap.needs_profile";
      readonly suggestedUsername: string;
    }
  | { readonly type: "bootstrap.authenticated"; readonly session: Session }
  | { readonly type: "signin.started" }
  | { readonly type: "signin.failed"; readonly error: string }
  | { readonly type: "profile.submit_started" }
  | { readonly type: "profile.submit_failed"; readonly error: string }
  | { readonly type: "profile.saved"; readonly session: Session }
  | { readonly type: "signed_out"; readonly error?: string }
  | { readonly type: "error.cleared" };

export function authSessionReducer(
  state: AuthState,
  action: AuthAction,
): AuthState {
  switch (action.type) {
    case "bootstrap.unauthenticated":
      return { status: "unauthenticated", error: action.error };

    case "bootstrap.needs_profile":
      return {
        status: "needsProfile",
        suggestedUsername: action.suggestedUsername,
        submitting: false,
      };

    case "bootstrap.authenticated":
      return { status: "authenticated", session: action.session };

    case "signin.started":
      return { status: "signingIn" };

    case "signin.failed":
      return { status: "unauthenticated", error: action.error };

    case "profile.submit_started":
      if (state.status !== "needsProfile") {
        return state;
      }
      return { ...state, submitting: true, error: undefined };

    case "profile.submit_failed":
      if (state.status !== "needsProfile") {
        return state;
      }
      return { ...state, submitting: false, error: action.error };

    case "profile.saved":
      return { status: "authenticated", session: action.session };

    case "signed_out":
      if (
        action.error === undefined &&
        state.status === "unauthenticated" &&
        state.error !== undefined
      ) {
        return state;
      }
      return { status: "unauthenticated", error: action.error };

    case "error.cleared":
      if (state.status === "unauthenticated" && state.error) {
        return { status: "unauthenticated" };
      }
      if (state.status === "needsProfile" && state.error) {
        return { ...state, error: undefined };
      }
      return state;
  }
}
