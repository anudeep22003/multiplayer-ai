/**
 * Pure domain selectors for the Thread Room feature (zero React or DOM imports).
 *
 * Maps persisted `Message` records and TanStack Query statuses into view models
 * and discriminated UI states (`RoomFeedState`, `SendMessageState`, `TriggerAIState`).
 */

import { ApiError } from "@/api/client";
import type { AsyncRequestStatus, UserId } from "@/domain/thread";
import type {
  Message,
  MessageViewModel,
  RoomFeedState,
  RoomSelectors,
  SendMessageState,
  TriggerAIState,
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
      case "conflict":
        return "AI is already responding in this thread.";
      case "invalid_input":
        return "Send a message before asking AI.";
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
  return messages.map((message) => {
    const isAssistant = message.role === "assistant";
    return {
      id: message.id,
      role: message.role,
      senderLabel: isAssistant ? "AI" : (message.senderUsername ?? "Unknown"),
      model: message.model,
      status: message.status,
      isOwnMessage: !isAssistant && message.senderId === currentUserId,
      isAssistant,
      content: message.content,
      createdAt: message.createdAt,
    };
  });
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

export function selectTriggerAIState(
  status: AsyncRequestStatus,
): TriggerAIState {
  if (status.isPending) {
    return { status: "triggering" };
  }

  if (status.isError) {
    return {
      status: "failed",
      message: formatRoomError(
        status.error,
        "Could not start AI response. Try again.",
      ),
    };
  }

  return { status: "idle" };
}

export function selectIsAIGenerating(
  messages: ReadonlyArray<Message>,
  triggerState: TriggerAIState,
): boolean {
  if (triggerState.status === "triggering") {
    return true;
  }

  return messages.some(
    (message) => message.role === "assistant" && message.status === "streaming",
  );
}

/**
 * Returns true only when the latest non-failed message in chronological order
 * is a human user message (blocking empty or already-answered threads while still
 * allowing retries right after a failed AI attempt).
 */
export function selectHasUnansweredUserMessage(
  messages: ReadonlyArray<Message>,
): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.status === "failed") {
      continue;
    }
    return message.role === "user";
  }

  return false;
}

// Compile-time guard: fails `tsc` if any selector drifts from `RoomSelectors` in contracts.ts.
const _contractCheck: RoomSelectors = {
  selectMessageViewModels,
  selectRoomFeedState,
  selectSendMessageState,
  selectTriggerAIState,
  selectIsAIGenerating,
  selectHasUnansweredUserMessage,
};
void _contractCheck;
