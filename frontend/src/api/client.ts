/**
 * Infrastructure layer — domain-free HTTP client and normalized API error boundary.
 *
 * Responsibilities:
 * - Own the single Axios instance configured with VITE_API_URL.
 * - Attach the deferred auth shim header (`X-Dev-User-Id`) from session storage
 *   (migrated here from `src/api/login.ts` in Phase 2; swapped for JWT in Step 6).
 * - Normalize Axios / unknown failures into typed `ApiError` values so features
 *   never inspect HTTP library internals directly.
 *
 * Deliberately domain-free: knows nothing about threads, users, or messages.
 */

import axios from "axios";
import { VITE_API_URL } from "@/lib/env";

export type ApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "invalid_input"
  | "network"
  | "invalid_response"
  | "server";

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

export const api = axios.create({ baseURL: VITE_API_URL });

// TODO(phase-2): Attach `X-Dev-User-Id` request interceptor here and migrate
// `src/api/login.ts` to import this shared `api` instance.

/**
 * Maps an unknown thrown value into a typed `ApiError`:
 * - existing ApiError -> returned as-is
 * - Axios error without response -> "network"
 * - 400 -> "invalid_input"
 * - 401 -> "unauthorized"
 * - 403 -> "forbidden"
 * - 404 -> "not_found"
 * - 5xx / other -> "server"
 */
export function toApiError(
  _cause: unknown,
  _fallbackMessage: string,
): ApiError {
  throw new Error("Not implemented: toApiError");
}
