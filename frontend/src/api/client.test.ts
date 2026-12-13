import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, configureApiAuth, toApiError } from "./client";

function makeAxiosStatusError(
  status: number,
  config: InternalAxiosRequestConfig = {
    headers: new AxiosHeaders(),
  } as InternalAxiosRequestConfig,
): AxiosError {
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

describe("api client 401 refresh and retry interceptor", () => {
  afterEach(() => {
    configureApiAuth(null);
  });

  it("refreshes once and replays the original request with the new Bearer token", async () => {
    const refreshAccessToken = vi.fn(async () => "fresh-jwt");
    const onUnauthorized = vi.fn();

    configureApiAuth({
      getAccessToken: async () => "stale-jwt",
      refreshAccessToken,
      onUnauthorized,
    });

    const seenHeaders: unknown[] = [];
    const response = await api.get("/threads", {
      adapter: async (config: InternalAxiosRequestConfig) => {
        const authHeader = config.headers.get("Authorization");
        seenHeaders.push(authHeader);

        if (authHeader === "Bearer stale-jwt") {
          throw makeAxiosStatusError(401, config);
        }

        return {
          data: { threads: [] },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      },
    });

    expect(response.data).toEqual({ threads: [] });
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(seenHeaders).toEqual(["Bearer stale-jwt", "Bearer fresh-jwt"]);
  });

  it("coalesces concurrent 401 responses onto a single refreshAccessToken call", async () => {
    let resolveRefresh: ((token: string | null) => void) | undefined;
    const refreshAccessToken = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const onUnauthorized = vi.fn();

    configureApiAuth({
      getAccessToken: async () => "stale-jwt",
      refreshAccessToken,
      onUnauthorized,
    });

    const makeAdapter = () => async (config: InternalAxiosRequestConfig) => {
      if (config.headers.get("Authorization") === "Bearer stale-jwt") {
        throw makeAxiosStatusError(401, config);
      }

      return {
        data: { path: config.url },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };

    const req1 = api.get("/threads", { adapter: makeAdapter() });
    const req2 = api.get("/me", { adapter: makeAdapter() });

    await vi.waitFor(() => {
      expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    });

    resolveRefresh?.("fresh-jwt-shared");

    const [res1, res2] = await Promise.all([req1, req2]);
    expect(res1.data).toEqual({ path: "/threads" });
    expect(res2.data).toEqual({ path: "/me" });
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("invokes onUnauthorized without retrying when refresh returns null", async () => {
    const refreshAccessToken = vi.fn(async () => null);
    const onUnauthorized = vi.fn();

    configureApiAuth({
      getAccessToken: async () => "stale-jwt",
      refreshAccessToken,
      onUnauthorized,
    });

    let attempts = 0;
    await expect(
      api.get("/threads", {
        adapter: async (config: InternalAxiosRequestConfig) => {
          attempts += 1;
          throw makeAxiosStatusError(401, config);
        },
      }),
    ).rejects.toThrow();

    expect(attempts).toBe(1);
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("stops after one retry and invokes onUnauthorized if the retry also returns 401", async () => {
    const refreshAccessToken = vi.fn(async () => "still-rejected-jwt");
    const onUnauthorized = vi.fn();

    configureApiAuth({
      getAccessToken: async () => "stale-jwt",
      refreshAccessToken,
      onUnauthorized,
    });

    let attempts = 0;
    await expect(
      api.get("/threads", {
        adapter: async (config: InternalAxiosRequestConfig) => {
          attempts += 1;
          throw makeAxiosStatusError(401, config);
        },
      }),
    ).rejects.toThrow();

    expect(attempts).toBe(2);
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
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
