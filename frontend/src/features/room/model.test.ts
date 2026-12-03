import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import type { AsyncRequestStatus } from "@/domain/thread";
import type { Message } from "./contracts";
import {
  selectMessageViewModels,
  selectRoomFeedState,
  selectSendMessageState,
} from "./model";

const IDLE_STATUS: AsyncRequestStatus = {
  isPending: false,
  isError: false,
  error: null,
};

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    threadId: "t-1",
    role: "user",
    senderId: "user-1",
    senderUsername: "alice",
    model: null,
    status: "complete",
    seq: 0,
    content: "Hi",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("room model selectors", () => {
  it("selectMessageViewModels flags only current user messages as isOwnMessage", () => {
    const viewModels = selectMessageViewModels(
      [
        makeMessage({ id: "m-1", senderId: "user-1", senderUsername: "alice" }),
        makeMessage({ id: "m-2", senderId: "user-2", senderUsername: "bob" }),
      ],
      "user-1",
    );

    expect(
      viewModels.map((m) => ({ id: m.id, isOwn: m.isOwnMessage })),
    ).toEqual([
      { id: "m-1", isOwn: true },
      { id: "m-2", isOwn: false },
    ]);
  });

  it("selectRoomFeedState distinguishes loading, forbidden, invalid, error, and ready", () => {
    expect(
      selectRoomFeedState({ isPending: true, isError: false, error: null }),
    ).toEqual({ status: "loading" });

    expect(
      selectRoomFeedState({
        isPending: false,
        isError: true,
        error: new ApiError("forbidden", "forbidden", 403),
      }),
    ).toEqual({
      status: "forbidden",
      message: "You are not a participant in this thread.",
    });

    expect(
      selectRoomFeedState({
        isPending: false,
        isError: true,
        error: new ApiError("invalid_input", "bad uuid", 400),
      }),
    ).toEqual({
      status: "invalid",
      message: "This thread link is invalid.",
    });

    expect(
      selectRoomFeedState({
        isPending: false,
        isError: true,
        error: new ApiError("network", "offline"),
      }),
    ).toEqual({
      status: "error",
      message:
        "Could not reach the server. Check your connection and try again.",
    });

    expect(selectRoomFeedState(IDLE_STATUS)).toEqual({ status: "ready" });
  });

  it("selectSendMessageState maps sending, failed, and idle statuses", () => {
    expect(
      selectSendMessageState({ isPending: true, isError: false, error: null }),
    ).toEqual({ status: "sending" });

    expect(
      selectSendMessageState({
        isPending: false,
        isError: true,
        error: new ApiError("server", "500", 500),
      }),
    ).toEqual({
      status: "failed",
      message: "Could not send message. Try again.",
    });

    expect(selectSendMessageState(IDLE_STATUS)).toEqual({ status: "idle" });
  });
});
