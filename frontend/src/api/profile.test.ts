import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "./client";
import { parseProfile, profileApi } from "./profile";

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

describe("profileApi", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates a valid profile payload", () => {
    expect(parseProfile({ userId: "user-1", username: "ada" })).toEqual({
      userId: "user-1",
      username: "ada",
    });
  });

  it("throws ApiError invalid_response on malformed profile payload", () => {
    expect(() => parseProfile({ userId: "" })).toThrowError(ApiError);
    try {
      parseProfile({ userId: "" });
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe("invalid_response");
    }
  });

  it("returns Session from GET /me on 200", async () => {
    const spy = vi
      .spyOn(api, "get")
      .mockResolvedValueOnce({ data: { userId: "u-1", username: "ada" } });

    const profile = await profileApi.getProfile();

    expect(spy).toHaveBeenCalledWith("/me");
    expect(profile).toEqual({ userId: "u-1", username: "ada" });
  });

  it("returns null from GET /me when backend responds 404", async () => {
    vi.spyOn(api, "get").mockRejectedValueOnce(makeAxiosStatusError(404));

    const profile = await profileApi.getProfile();

    expect(profile).toBeNull();
  });

  it("rethrows normalized ApiError for non-404 GET /me failures", async () => {
    vi.spyOn(api, "get").mockRejectedValueOnce(makeAxiosStatusError(500));

    await expect(profileApi.getProfile()).rejects.toMatchObject({
      code: "server",
      status: 500,
    });
  });

  it("submits username via PUT /me and parses Session", async () => {
    const spy = vi
      .spyOn(api, "put")
      .mockResolvedValueOnce({ data: { userId: "u-1", username: "ada" } });

    const profile = await profileApi.saveProfile("ada");

    expect(spy).toHaveBeenCalledWith("/me", { username: "ada" });
    expect(profile).toEqual({ userId: "u-1", username: "ada" });
  });

  it("normalizes PUT /me 400 errors as invalid_input", async () => {
    vi.spyOn(api, "put").mockRejectedValueOnce(makeAxiosStatusError(400));

    await expect(profileApi.saveProfile("bad name")).rejects.toMatchObject({
      code: "invalid_input",
      status: 400,
    });
  });
});
