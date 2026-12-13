/**
 * Supabase implementation of the provider-agnostic `AuthProvider` contract.
 * This is the sole module in `frontend/src/` that imports `@supabase/supabase-js`.
 */

import {
  createClient,
  type Session as SupabaseSession,
} from "@supabase/supabase-js";
import { getSupabaseEnv } from "@/lib/env";
import type {
  AuthPrincipal,
  AuthProvider,
  AuthProviderEvent,
} from "./contracts";
import { deriveSuggestedUsername } from "./username";

function toPrincipal(session: SupabaseSession): AuthPrincipal {
  const metadata = session.user.user_metadata ?? {};

  return {
    accessToken: session.access_token,
    suggestedUsername: deriveSuggestedUsername({
      givenName: metadata.given_name,
      fullName: metadata.full_name,
      name: metadata.name,
      email: session.user.email,
    }),
  };
}

export function createSupabaseAuthProvider(): AuthProvider {
  const { url, anonKey } = getSupabaseEnv();

  const client = createClient(url, anonKey, {
    auth: {
      flowType: "pkce",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });

  let inFlightRefresh: Promise<string | null> | null = null;

  async function refreshAccessToken(): Promise<string | null> {
    if (!inFlightRefresh) {
      inFlightRefresh = client.auth
        .refreshSession()
        .then(({ data, error }) =>
          error ? null : (data.session?.access_token ?? null),
        )
        .catch(() => null)
        .finally(() => {
          inFlightRefresh = null;
        });
    }

    return inFlightRefresh;
  }

  return {
    async getInitialPrincipal(): Promise<AuthPrincipal | null> {
      const { data, error } = await client.auth.getSession();
      if (error || !data.session) {
        return null;
      }

      return toPrincipal(data.session);
    },

    async getAccessToken(): Promise<string | null> {
      const { data, error } = await client.auth.getSession();
      if (error || !data.session) {
        return null;
      }

      return data.session.access_token;
    },

    refreshAccessToken,

    async signInWithGoogle(redirectTo: string): Promise<void> {
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });

      if (error) {
        throw new Error(error.message || "Google sign-in failed.");
      }
    },

    async signOut(): Promise<void> {
      const { error } = await client.auth.signOut();
      if (error) {
        throw new Error(error.message || "Sign-out failed.");
      }
    },

    subscribe(listener: (event: AuthProviderEvent) => void): () => void {
      const {
        data: { subscription },
      } = client.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT" || !session) {
          listener({ type: "signed_out" });
          return;
        }

        if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
          listener({
            type: "signed_in",
            principal: toPrincipal(session),
          });
        }
      });

      return () => {
        subscription.unsubscribe();
      };
    },
  };
}
