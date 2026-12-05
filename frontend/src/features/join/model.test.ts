import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import type { AsyncRequestStatus } from "@/domain/thread";
import {
  buildShareUrl,
  selectJoinSubmitState,
  validateInviteToken,
} from "./model";

const IDLE_STATUS: AsyncRequestStatus = {
  isPending: false,
  isError: false,
  error: null,
};

describe("join model selectors", () => {
  it("validateInviteToken returns empty for blank input", () => {
    expect(validateInviteToken("")).toEqual({ status: "empty" });
    expect(validateInviteToken("   ")).toEqual({ status: "empty" });
  });

  it("validateInviteToken trims and accepts URL-safe tokens", () => {
    expect(validateInviteToken("  abcDEF0123_-xyz  ")).toEqual({
      status: "valid",
      token: "abcDEF0123_-xyz",
    });
  });

  it("validateInviteToken rejects URLs, spaces, and too-short strings", () => {
    expect(validateInviteToken("short")).toEqual({
      status: "invalid",
      message: "Invalid invite token.",
    });
    expect(validateInviteToken("https://app.example.com/?jt=abc12345")).toEqual(
      {
        status: "invalid",
        message: "Invalid invite token.",
      },
    );
    expect(validateInviteToken("token with spaces")).toEqual({
      status: "invalid",
      message: "Invalid invite token.",
    });
  });

  it("selectJoinSubmitState maps pending, 404, network, and idle states", () => {
    expect(
      selectJoinSubmitState({ isPending: true, isError: false, error: null }),
    ).toEqual({ status: "joining" });

    expect(
      selectJoinSubmitState({
        isPending: false,
        isError: true,
        error: new ApiError("not_found", "not found", 404),
      }),
    ).toEqual({
      status: "failed",
      message: "Thread not found. Check the invite token and try again.",
    });

    expect(
      selectJoinSubmitState({
        isPending: false,
        isError: true,
        error: new ApiError("network", "offline"),
      }),
    ).toEqual({
      status: "failed",
      message:
        "Could not reach the server. Check your connection and try again.",
    });

    expect(selectJoinSubmitState(IDLE_STATUS)).toEqual({ status: "idle" });
  });

  it("buildShareUrl builds a canonical short /?jt= link", () => {
    expect(buildShareUrl("https://chat.example.com/", "tok_12345678")).toBe(
      "https://chat.example.com/?jt=tok_12345678",
    );
  });
});
