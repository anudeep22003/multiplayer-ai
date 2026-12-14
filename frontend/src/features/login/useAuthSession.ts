/**
 * Auth session controller hook.
 *
 * Orchestrates identity/profile I/O against injected `AuthProvider` and
 * `ProfileGateway` boundaries while delegating state transitions to the pure
 * `authSessionReducer` in `model.ts`.
 */

import { useCallback, useEffect, useReducer, useRef } from "react";
import { type ProfileGateway, profileApi } from "@/api/profile";
import type { AuthPrincipal, AuthProvider, Session } from "@/auth/contracts";
import { validateUsername } from "@/auth/username";
import { type AuthState, authSessionReducer } from "./model";

export interface UseAuthSessionOptions {
  readonly authProvider: AuthProvider;
  readonly profileGateway?: ProfileGateway;
  readonly onSessionChange?: (session: Session | null) => void;
  readonly onSignedOut?: () => void;
}

export const SESSION_EXPIRED_MESSAGE =
  "Your session expired. Please sign in again.";

export interface AuthSessionController {
  readonly state: AuthState;
  signInWithGoogle(redirectTo?: string): Promise<void>;
  completeProfile(rawUsername: string): Promise<void>;
  signOut(): Promise<void>;
  handleSessionExpired(): Promise<void>;
  clearError(): void;
}

function getErrorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message.trim().length > 0
    ? cause.message
    : fallback;
}

export function useAuthSession({
  authProvider,
  profileGateway = profileApi,
  onSessionChange,
  onSignedOut,
}: UseAuthSessionOptions): AuthSessionController {
  const [state, dispatch] = useReducer(authSessionReducer, {
    status: "bootstrapping",
  });

  const statusRef = useRef<AuthState["status"]>(state.status);
  statusRef.current = state.status;

  const onSessionChangeRef = useRef(onSessionChange);
  onSessionChangeRef.current = onSessionChange;

  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;

  const generationRef = useRef(0);

  const resolvePrincipal = useCallback(
    async (principal: AuthPrincipal, generation: number) => {
      try {
        const profile = await profileGateway.getProfile();
        if (generation !== generationRef.current) {
          return;
        }

        if (profile) {
          onSessionChangeRef.current?.(profile);
          dispatch({ type: "bootstrap.authenticated", session: profile });
          return;
        }

        onSessionChangeRef.current?.(null);
        dispatch({
          type: "bootstrap.needs_profile",
          suggestedUsername: principal.suggestedUsername,
        });
      } catch (cause) {
        if (generation !== generationRef.current) {
          return;
        }

        onSessionChangeRef.current?.(null);
        dispatch({
          type: "bootstrap.unauthenticated",
          error: getErrorMessage(cause, "Could not load your profile."),
        });
      }
    },
    [profileGateway],
  );

  useEffect(() => {
    const bootstrapGen = ++generationRef.current;

    void authProvider
      .getInitialPrincipal()
      .then((principal) => {
        if (bootstrapGen !== generationRef.current) {
          return;
        }

        if (!principal) {
          onSessionChangeRef.current?.(null);
          dispatch({ type: "bootstrap.unauthenticated" });
          return;
        }

        return resolvePrincipal(principal, bootstrapGen);
      })
      .catch((cause) => {
        if (bootstrapGen !== generationRef.current) {
          return;
        }

        onSessionChangeRef.current?.(null);
        dispatch({
          type: "bootstrap.unauthenticated",
          error: getErrorMessage(cause, "Could not restore your session."),
        });
      });

    const unsubscribe = authProvider.subscribe((event) => {
      if (event.type === "signed_out") {
        generationRef.current += 1;
        onSessionChangeRef.current?.(null);
        onSignedOutRef.current?.();
        dispatch({ type: "signed_out" });
        return;
      }

      if (
        statusRef.current === "authenticated" ||
        statusRef.current === "needsProfile"
      ) {
        return;
      }

      const eventGen = ++generationRef.current;
      void resolvePrincipal(event.principal, eventGen);
    });

    return () => {
      generationRef.current += 1;
      unsubscribe();
    };
  }, [authProvider, resolvePrincipal]);

  const signInWithGoogle = useCallback(
    async (redirectTo?: string) => {
      dispatch({ type: "signin.started" });

      try {
        const targetRedirect =
          redirectTo ??
          (typeof window !== "undefined" ? window.location.origin : "/");
        await authProvider.signInWithGoogle(targetRedirect);
      } catch (cause) {
        dispatch({
          type: "signin.failed",
          error: getErrorMessage(cause, "Google sign-in failed."),
        });
      }
    },
    [authProvider],
  );

  const completeProfile = useCallback(
    async (rawUsername: string) => {
      const validation = validateUsername(rawUsername);
      if (!validation.ok) {
        dispatch({ type: "profile.submit_failed", error: validation.error });
        return;
      }

      dispatch({ type: "profile.submit_started" });

      try {
        const session = await profileGateway.saveProfile(validation.username);
        onSessionChangeRef.current?.(session);
        dispatch({ type: "profile.saved", session });
      } catch (cause) {
        dispatch({
          type: "profile.submit_failed",
          error: getErrorMessage(cause, "Could not save your username."),
        });
      }
    },
    [profileGateway],
  );

  const signOut = useCallback(async () => {
    generationRef.current += 1;

    try {
      await authProvider.signOut();
    } finally {
      onSessionChangeRef.current?.(null);
      onSignedOutRef.current?.();
      dispatch({ type: "signed_out" });
    }
  }, [authProvider]);

  const handleSessionExpired = useCallback(async () => {
    generationRef.current += 1;

    try {
      await authProvider.signOut();
    } catch {
      // Ignore sign-out transport errors when the session is already invalid.
    } finally {
      onSessionChangeRef.current?.(null);
      onSignedOutRef.current?.();
      dispatch({ type: "signed_out", error: SESSION_EXPIRED_MESSAGE });
    }
  }, [authProvider]);

  const clearError = useCallback(() => {
    dispatch({ type: "error.cleared" });
  }, []);

  return {
    state,
    signInWithGoogle,
    completeProfile,
    signOut,
    handleSessionExpired,
    clearError,
  };
}
