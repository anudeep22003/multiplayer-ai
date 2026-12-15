import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import {
  type AsyncRequestStatus,
  MAX_THREAD_TITLE_LENGTH,
  type Thread,
} from "@/domain/thread";
import {
  selectCreateThreadState,
  selectLobbyLoadState,
  selectRenameThreadState,
  selectThreadSummaries,
  validateThreadTitle,
} from "./model";

const IDLE_STATUS: AsyncRequestStatus = {
  isPending: false,
  isError: false,
  error: null,
};

function makeThread(id: string, title: string): Thread {
  return {
    id,
    title,
    inviteToken: `tok-${id}`,
    createdBy: "user-1",
    aiStatus: "idle",
    createdAt: "2026-11-28T10:00:00Z",
    updatedAt: "2026-11-28T10:00:00Z",
  };
}

describe("lobby model selectors", () => {
  it("selectThreadSummaries marks only the thread matching activeThreadId as active", () => {
    const summaries = selectThreadSummaries(
      [makeThread("t-1", "First"), makeThread("t-2", "Second")],
      "t-2",
    );

    expect(summaries).toEqual([
      {
        id: "t-1",
        title: "First",
        updatedAt: "2026-11-28T10:00:00Z",
        isActive: false,
      },
      {
        id: "t-2",
        title: "Second",
        updatedAt: "2026-11-28T10:00:00Z",
        isActive: true,
      },
    ]);
  });

  it("selectLobbyLoadState returns loading while pending and ready when idle", () => {
    expect(
      selectLobbyLoadState({ isPending: true, isError: false, error: null }),
    ).toEqual({ status: "loading" });

    expect(selectLobbyLoadState(IDLE_STATUS)).toEqual({ status: "ready" });
  });

  it("selectLobbyLoadState formats network vs server errors cleanly", () => {
    expect(
      selectLobbyLoadState({
        isPending: false,
        isError: true,
        error: new ApiError("network", "offline"),
      }),
    ).toEqual({
      status: "error",
      message:
        "Could not reach the server. Check your connection and try again.",
    });

    expect(
      selectLobbyLoadState({
        isPending: false,
        isError: true,
        error: new ApiError("server", "500", 500),
      }),
    ).toEqual({
      status: "error",
      message: "Could not load your threads. Try again.",
    });
  });

  it("selectCreateThreadState maps pending, failed, and idle statuses", () => {
    expect(
      selectCreateThreadState({ isPending: true, isError: false, error: null }),
    ).toEqual({ status: "creating" });

    expect(
      selectCreateThreadState({
        isPending: false,
        isError: true,
        error: new ApiError("unauthorized", "401", 401),
      }),
    ).toEqual({
      status: "failed",
      message: "Your session expired. Log in again to continue.",
    });

    expect(selectCreateThreadState(IDLE_STATUS)).toEqual({ status: "idle" });
  });

  it("selectRenameThreadState maps pending, forbidden, invalid_input, and idle statuses", () => {
    expect(
      selectRenameThreadState({ isPending: true, isError: false, error: null }),
    ).toEqual({ status: "renaming" });

    expect(
      selectRenameThreadState({
        isPending: false,
        isError: true,
        error: new ApiError("forbidden", "403", 403),
      }),
    ).toEqual({
      status: "failed",
      message: "You don't have permission to modify this thread.",
    });

    expect(
      selectRenameThreadState({
        isPending: false,
        isError: true,
        error: new ApiError("invalid_input", "400", 400),
      }),
    ).toEqual({
      status: "failed",
      message: `Thread title must be between 1 and ${MAX_THREAD_TITLE_LENGTH} characters.`,
    });

    expect(selectRenameThreadState(IDLE_STATUS)).toEqual({ status: "idle" });
  });

  it("validateThreadTitle trims valid titles and rejects blank or over-limit titles", () => {
    expect(validateThreadTitle("  Sprint Planning  ")).toEqual({
      status: "valid",
      trimmed: "Sprint Planning",
    });

    expect(validateThreadTitle("   ")).toEqual({
      status: "invalid",
      reason: "empty",
      message: "Thread title cannot be empty.",
    });

    expect(validateThreadTitle("a".repeat(MAX_THREAD_TITLE_LENGTH))).toEqual({
      status: "valid",
      trimmed: "a".repeat(MAX_THREAD_TITLE_LENGTH),
    });

    expect(
      validateThreadTitle("é".repeat(MAX_THREAD_TITLE_LENGTH + 1)),
    ).toEqual({
      status: "invalid",
      reason: "too_long",
      message: `Thread title must be ${MAX_THREAD_TITLE_LENGTH} characters or fewer.`,
    });
  });
});
