import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import type { AsyncRequestStatus } from "@/domain/thread";
import type { Message } from "./contracts";
import {
  selectHasUnansweredUserMessage,
  selectIsAIGenerating,
  selectMessageViewModels,
  selectRoomFeedState,
  selectSendMessageState,
  selectTriggerAIState,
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
  it("selectMessageViewModels maps user and assistant labels and ownership flags", () => {
    const viewModels = selectMessageViewModels(
      [
        makeMessage({ id: "m-1", senderId: "user-1", senderUsername: "alice" }),
        makeMessage({ id: "m-2", senderId: "user-2", senderUsername: "bob" }),
        makeMessage({
          id: "m-3",
          role: "assistant",
          senderId: null,
          senderUsername: null,
          model: "mock-v1",
          status: "streaming",
          content: "Thinking",
        }),
      ],
      "user-1",
    );

    expect(
      viewModels.map((m) => ({
        id: m.id,
        label: m.senderLabel,
        isOwn: m.isOwnMessage,
        isAI: m.isAssistant,
      })),
    ).toEqual([
      { id: "m-1", label: "alice", isOwn: true, isAI: false },
      { id: "m-2", label: "bob", isOwn: false, isAI: false },
      { id: "m-3", label: "AI", isOwn: false, isAI: true },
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

  it("selectTriggerAIState maps triggering, 409 conflict, 400 invalid_input, generic errors, and idle", () => {
    expect(
      selectTriggerAIState({ isPending: true, isError: false, error: null }),
    ).toEqual({ status: "triggering" });

    expect(
      selectTriggerAIState({
        isPending: false,
        isError: true,
        error: new ApiError("conflict", "busy", 409),
      }),
    ).toEqual({
      status: "failed",
      message: "AI is already responding in this thread.",
    });

    expect(
      selectTriggerAIState({
        isPending: false,
        isError: true,
        error: new ApiError("invalid_input", "no prompt", 400),
      }),
    ).toEqual({
      status: "failed",
      message: "Send a message before asking AI.",
    });

    expect(
      selectTriggerAIState({
        isPending: false,
        isError: true,
        error: new ApiError("server", "500", 500),
      }),
    ).toEqual({
      status: "failed",
      message: "Could not start AI response. Try again.",
    });

    expect(selectTriggerAIState(IDLE_STATUS)).toEqual({ status: "idle" });
  });

  it("selectIsAIGenerating returns true when triggering or when a streaming assistant row exists", () => {
    expect(selectIsAIGenerating([], { status: "idle" })).toBe(false);
    expect(selectIsAIGenerating([], { status: "triggering" })).toBe(true);
    expect(
      selectIsAIGenerating(
        [
          makeMessage({
            id: "ai-1",
            role: "assistant",
            senderId: null,
            senderUsername: null,
            status: "streaming",
          }),
        ],
        { status: "idle" },
      ),
    ).toBe(true);
    expect(
      selectIsAIGenerating(
        [
          makeMessage({
            id: "ai-1",
            role: "assistant",
            senderId: null,
            senderUsername: null,
            status: "complete",
          }),
        ],
        { status: "idle" },
      ),
    ).toBe(false);
  });

  it("selectHasUnansweredUserMessage requires the latest non-failed message to be from a user", () => {
    expect(selectHasUnansweredUserMessage([])).toBe(false);
    expect(selectHasUnansweredUserMessage([makeMessage({ id: "u-1" })])).toBe(
      true,
    );
    expect(
      selectHasUnansweredUserMessage([
        makeMessage({ id: "u-1" }),
        makeMessage({
          id: "ai-1",
          role: "assistant",
          senderId: null,
          senderUsername: null,
          status: "complete",
        }),
      ]),
    ).toBe(false);
    expect(
      selectHasUnansweredUserMessage([
        makeMessage({ id: "u-1" }),
        makeMessage({
          id: "ai-1",
          role: "assistant",
          senderId: null,
          senderUsername: null,
          status: "streaming",
        }),
      ]),
    ).toBe(false);
    // Failed AI attempts must not lock out retry.
    expect(
      selectHasUnansweredUserMessage([
        makeMessage({ id: "u-1" }),
        makeMessage({
          id: "ai-1",
          role: "assistant",
          senderId: null,
          senderUsername: null,
          status: "failed",
        }),
      ]),
    ).toBe(true);
    expect(
      selectHasUnansweredUserMessage([
        makeMessage({
          id: "ai-1",
          role: "assistant",
          senderId: null,
          senderUsername: null,
          status: "failed",
        }),
      ]),
    ).toBe(false);
  });
});
