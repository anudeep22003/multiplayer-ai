/**
 * Infrastructure layer — domain-free HTTP client and normalized API error boundary.
 *
 * Abstraction purpose:
 * - Centralizes Axios configuration, dependency-injected Bearer token injection,
 *   and single-flight reactive `401` token refresh + retry-once handling so features
 *   never configure HTTP clients or interact with auth SDKs directly.
 * - Normalizes Axios/network failures into a typed `ApiError` union so feature models
 *   can branch on domain-meaningful error codes without importing Axios.
 *
 * Deliberately domain-free: knows nothing about threads, users, or messages.
 */

import axios, { type InternalAxiosRequestConfig, isAxiosError } from "axios";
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
  readonly refreshAccessToken?: () => Promise<string | null>;
  readonly onUnauthorized?: () => void;
}

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _authRetried?: boolean;
}

let authConfig: ApiAuthConfig | null = null;
let inFlightRefresh: Promise<string | null> | null = null;

/** Wires the async access-token provider at app startup (`main.tsx`) without coupling `api/` to any auth SDK. */
export function configureApiAuth(config: ApiAuthConfig | null): void {
  authConfig = config;
  inFlightRefresh = null;
}

function coalesceRefresh(
  refreshFn: () => Promise<string | null>,
): Promise<string | null> {
  if (!inFlightRefresh) {
    inFlightRefresh = Promise.resolve()
      .then(() => refreshFn())
      .catch(() => null)
      .finally(() => {
        inFlightRefresh = null;
      });
  }

  return inFlightRefresh;
}

export const api = axios.create({ baseURL: VITE_API_URL });

api.interceptors.request.use(async (request) => {
  const retryable = request as RetryableRequestConfig;
  if (retryable._authRetried) {
    return request;
  }

  const token = authConfig ? await authConfig.getAccessToken() : null;
  if (token) {
    request.headers.set("Authorization", `Bearer ${token}`);
  }

  return request;
});

api.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (
      !isAxiosError(error) ||
      error.response?.status !== 401 ||
      !error.config
    ) {
      throw error;
    }

    const originalRequest = error.config as RetryableRequestConfig;
    const currentAuth = authConfig;

    if (originalRequest._authRetried || !currentAuth?.refreshAccessToken) {
      currentAuth?.onUnauthorized?.();
      throw error;
    }

    originalRequest._authRetried = true;

    const freshToken = await coalesceRefresh(currentAuth.refreshAccessToken);
    if (!freshToken) {
      currentAuth.onUnauthorized?.();
      throw error;
    }

    originalRequest.headers.set("Authorization", `Bearer ${freshToken}`);
    return api.request(originalRequest);
  },
);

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
