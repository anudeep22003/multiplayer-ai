import { describe, expect, it } from "vitest";
import { type AuthState, authSessionReducer } from "./useAuthSession";

describe("authSessionReducer", () => {
  it("transitions from bootstrapping to unauthenticated, needsProfile, or authenticated", () => {
    const initial: AuthState = { status: "bootstrapping" };

    expect(
      authSessionReducer(initial, { type: "bootstrap.unauthenticated" }),
    ).toEqual({ status: "unauthenticated", error: undefined });

    expect(
      authSessionReducer(initial, {
        type: "bootstrap.needs_profile",
        suggestedUsername: "ada",
      }),
    ).toEqual({
      status: "needsProfile",
      suggestedUsername: "ada",
      submitting: false,
    });

    const session = { userId: "u-1", username: "ada" };
    expect(
      authSessionReducer(initial, {
        type: "bootstrap.authenticated",
        session,
      }),
    ).toEqual({ status: "authenticated", session });
  });

  it("handles sign-in start, failure, and error clearing", () => {
    const unauth: AuthState = { status: "unauthenticated" };
    const signingIn = authSessionReducer(unauth, { type: "signin.started" });
    expect(signingIn).toEqual({ status: "signingIn" });

    const failed = authSessionReducer(signingIn, {
      type: "signin.failed",
      error: "OAuth popup blocked",
    });
    expect(failed).toEqual({
      status: "unauthenticated",
      error: "OAuth popup blocked",
    });

    expect(authSessionReducer(failed, { type: "error.cleared" })).toEqual({
      status: "unauthenticated",
    });
  });

  it("handles onboarding submission lifecycle and error clearing", () => {
    const needsProfile: AuthState = {
      status: "needsProfile",
      suggestedUsername: "ada",
      submitting: false,
    };

    const submitting = authSessionReducer(needsProfile, {
      type: "profile.submit_started",
    });
    expect(submitting).toEqual({
      status: "needsProfile",
      suggestedUsername: "ada",
      submitting: true,
      error: undefined,
    });

    const failed = authSessionReducer(submitting, {
      type: "profile.submit_failed",
      error: "Username cannot contain spaces.",
    });
    expect(failed).toEqual({
      status: "needsProfile",
      suggestedUsername: "ada",
      submitting: false,
      error: "Username cannot contain spaces.",
    });

    const cleared = authSessionReducer(failed, { type: "error.cleared" });
    expect(cleared).toEqual({
      status: "needsProfile",
      suggestedUsername: "ada",
      submitting: false,
      error: undefined,
    });

    const session = { userId: "u-1", username: "ada" };
    expect(
      authSessionReducer(submitting, { type: "profile.saved", session }),
    ).toEqual({ status: "authenticated", session });
  });

  it("transitions to unauthenticated on sign out with optional message", () => {
    const authed: AuthState = {
      status: "authenticated",
      session: { userId: "u-1", username: "ada" },
    };

    expect(authSessionReducer(authed, { type: "signed_out" })).toEqual({
      status: "unauthenticated",
      error: undefined,
    });

    expect(
      authSessionReducer(authed, {
        type: "signed_out",
        error: "Your session expired. Please sign in again.",
      }),
    ).toEqual({
      status: "unauthenticated",
      error: "Your session expired. Please sign in again.",
    });
  });
});
