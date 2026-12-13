type UrlEnvKey = "VITE_API_URL" | "VITE_WS_URL" | "VITE_SUPABASE_URL";

function requireUrlEnv(
  key: UrlEnvKey,
  allowedProtocols: readonly string[],
): string {
  const raw = import.meta.env[key]?.trim();
  if (!raw) {
    throw new Error(
      `Missing required environment variable: ${key}. Copy .env.example to .env.local and configure it.`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid URL in environment variable ${key}: "${raw}".`);
  }

  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(
      `Invalid protocol "${parsed.protocol}" for ${key}: expected ${allowedProtocols.join(" or ")}.`,
    );
  }

  return raw;
}

export const VITE_API_URL = requireUrlEnv("VITE_API_URL", ["http:", "https:"]);
export const VITE_WS_URL = import.meta.env.VITE_WS_URL
  ? requireUrlEnv("VITE_WS_URL", ["ws:", "wss:"])
  : undefined;

export const env = {
  VITE_API_URL,
  VITE_WS_URL,
} as const;

export interface SupabaseEnv {
  readonly url: string;
  readonly anonKey: string;
}

/**
 * Lazily validates Supabase environment variables when constructing the real
 * auth provider at app startup so tests injecting fakes do not require them.
 */
export function getSupabaseEnv(): SupabaseEnv {
  const url = requireUrlEnv("VITE_SUPABASE_URL", ["http:", "https:"]);
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!anonKey) {
    throw new Error(
      "Missing required environment variable: VITE_SUPABASE_ANON_KEY. Copy .env.example to .env.local and configure it.",
    );
  }

  return { url, anonKey };
}
