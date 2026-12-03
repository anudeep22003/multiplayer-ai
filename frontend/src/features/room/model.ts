/**
 * Pure domain selectors for the Thread Room feature (zero React or DOM imports).
 *
 * Maps persisted `Message` records and TanStack Query statuses into view models
 * and discriminated UI states (`RoomFeedState`, `SendMessageState`).
 */

import { ApiError } from "@/api/client";
import type { AsyncRequestStatus, UserId } from "@/domain/thread";
import type {
  Message,
  MessageViewModel,
  RoomFeedState,
  RoomSelectors,
  SendMessageState,
} from "./contracts";

function formatRoomError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "network":
        return "Could not reach the server. Check your connection and try again.";
      case "unauthorized":
        return "Your session expired. Log in again to continue.";
      case "forbidden":
        return "You do not have access to this thread.";
      case "invalid_response":
        return error.message;
      default:
        return fallback;
    }
  }

  return fallback;
}

export function selectMessageViewModels(
  messages: ReadonlyArray<Message>,
  currentUserId: UserId,
): ReadonlyArray<MessageViewModel> {
  return messages.map((message) => ({
    id: message.id,
    senderId: message.senderId ?? "ai",
    senderUsername: message.senderUsername ?? "AI",
    isOwnMessage: message.senderId === currentUserId,
    content: message.content,
    createdAt: message.createdAt,
  }));
}

export function selectRoomFeedState(status: AsyncRequestStatus): RoomFeedState {
  if (status.isPending) {
    return { status: "loading" };
  }

  if (status.isError) {
    if (status.error instanceof ApiError) {
      if (status.error.code === "forbidden") {
        return {
          status: "forbidden",
          message: "You are not a participant in this thread.",
        };
      }

      if (status.error.code === "invalid_input") {
        return {
          status: "invalid",
          message: "This thread link is invalid.",
        };
      }
    }

    return {
      status: "error",
      message: formatRoomError(
        status.error,
        "Could not load messages. Try again.",
      ),
    };
  }

  return { status: "ready" };
}

export function selectSendMessageState(
  status: AsyncRequestStatus,
): SendMessageState {
  if (status.isPending) {
    return { status: "sending" };
  }

  if (status.isError) {
    return {
      status: "failed",
      message: formatRoomError(
        status.error,
        "Could not send message. Try again.",
      ),
    };
  }

  return { status: "idle" };
}

// Compile-time guard: fails `tsc` if any selector drifts from `RoomSelectors` in contracts.ts.
const _contractCheck: RoomSelectors = {
  selectMessageViewModels,
  selectRoomFeedState,
  selectSendMessageState,
};
void _contractCheck;
