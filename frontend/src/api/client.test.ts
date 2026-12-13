import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from "axios";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError, api, configureApiAuth, toApiError } from "./client";

function makeAxiosStatusError(status: number): AxiosError {
  const config = { headers: new AxiosHeaders() };

  return new AxiosError("Request failed", "ERR_BAD_REQUEST", config, null, {
    data: null,
    status,
    statusText: "",
    headers: {},
    config,
  });
}

describe("api client auth header injection", () => {
  afterEach(() => {
    configureApiAuth(null);
  });

  it("attaches Authorization Bearer header when access token is present", async () => {
    configureApiAuth({ getAccessToken: async () => "jwt-token-123" });

    let capturedAuth: unknown;
    await api.get("/me", {
      adapter: async (config: InternalAxiosRequestConfig) => {
        capturedAuth = config.headers.get("Authorization");
        return {
          data: { ok: true },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      },
    });

    expect(capturedAuth).toBe("Bearer jwt-token-123");
  });

  it("omits Authorization header when token is null or auth is unconfigured", async () => {
    configureApiAuth({ getAccessToken: async () => null });

    let capturedAuth: unknown;
    await api.get("/health", {
      adapter: async (config: InternalAxiosRequestConfig) => {
        capturedAuth = config.headers.get("Authorization");
        return {
          data: { ok: true },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      },
    });

    expect(capturedAuth).toBeUndefined();
  });
});

describe("api client error normalization", () => {
  it("returns an existing ApiError unchanged", () => {
    const existing = new ApiError("invalid_response", "Bad shape");

    expect(toApiError(existing, "Fallback")).toBe(existing);
  });

  it("maps an Axios network failure without a response to network", () => {
    const networkErr = new AxiosError("Network Error", "ERR_NETWORK");

    const normalized = toApiError(networkErr, "Fallback");

    expect(normalized).toBeInstanceOf(ApiError);
    expect(normalized.code).toBe("network");
    expect(normalized.status).toBeNull();
  });

  it("maps HTTP 400, 401, 403, 404, 409, and 5xx responses to typed codes", () => {
    const cases = [
      { status: 400, expectedCode: "invalid_input" },
      { status: 401, expectedCode: "unauthorized" },
      { status: 403, expectedCode: "forbidden" },
      { status: 404, expectedCode: "not_found" },
      { status: 409, expectedCode: "conflict" },
      { status: 500, expectedCode: "server" },
      { status: 503, expectedCode: "server" },
    ] as const;

    for (const { status, expectedCode } of cases) {
      const normalized = toApiError(makeAxiosStatusError(status), "Fallback");

      expect(normalized.code).toBe(expectedCode);
      expect(normalized.status).toBe(status);
      expect(normalized.message).toBe("Fallback");
    }
  });

  it("maps unknown non-Axios errors to server with fallback message", () => {
    const normalized = toApiError(new Error("boom"), "Request failed.");

    expect(normalized).toBeInstanceOf(ApiError);
    expect(normalized.code).toBe("server");
    expect(normalized.status).toBeNull();
    expect(normalized.message).toBe("Request failed.");
  });
});
