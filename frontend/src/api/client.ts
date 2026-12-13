/**
 * Infrastructure layer — domain-free HTTP client and normalized API error boundary.
 *
 * Abstraction purpose:
 * - Centralizes Axios configuration and dependency-injected Bearer token injection in one
 *   module so features never configure HTTP clients or read auth SDK tokens directly.
 * - Normalizes Axios/network failures into a typed `ApiError` union so feature models
 *   can branch on domain-meaningful error codes without importing Axios.
 *
 * Deliberately domain-free: knows nothing about threads, users, or messages.
 */

import axios, { isAxiosError } from "axios";
import { VITE_API_URL } from "@/lib/env";

export type ApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid_input"
  | "network"
  | "invalid_response"
  | "server";

/**
 * Typed boundary error raised by API gateways.
 * Uses explicit fields instead of TS constructor parameter properties to comply
 * with `erasableSyntaxOnly: true` in tsconfig.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number | null;

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export interface ApiAuthConfig {
  readonly getAccessToken: () => Promise<string | null>;
}

let authConfig: ApiAuthConfig | null = null;

/** Wires the async access-token provider at app startup (`main.tsx`) without coupling `api/` to any auth SDK. */
export function configureApiAuth(config: ApiAuthConfig | null): void {
  authConfig = config;
}

export const api = axios.create({ baseURL: VITE_API_URL });

api.interceptors.request.use(async (request) => {
  const token = authConfig ? await authConfig.getAccessToken() : null;
  if (token) {
    request.headers.set("Authorization", `Bearer ${token}`);
  }

  return request;
});

function statusToErrorCode(status: number): ApiErrorCode {
  switch (status) {
    case 400:
      return "invalid_input";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    default:
      return "server";
  }
}

/**
 * Normalizes an unknown failure into an `ApiError`.
 * Note: callers forwarding an `AbortSignal` should let `axios.isCancel(cause)`
 * propagate untouched so TanStack Query recognizes cancelled requests cleanly.
 */
export function toApiError(cause: unknown, fallbackMessage: string): ApiError {
  if (cause instanceof ApiError) {
    return cause;
  }

  if (isAxiosError(cause)) {
    // In Axios, a missing `response` indicates a network/DNS/CORS/offline failure
    // where the server was never reached.
    if (!cause.response) {
      return new ApiError(
        "network",
        "Could not reach the server. Check your connection and try again.",
      );
    }

    const status = cause.response.status;
    return new ApiError(statusToErrorCode(status), fallbackMessage, status);
  }

  return new ApiError("server", fallbackMessage);
}
