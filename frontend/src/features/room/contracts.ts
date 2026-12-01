/**
 * Single source of truth for the Thread Room feature contract (Slice 3 — REST).
 *
 * Scoped strictly to messages over REST; Slice 4 adds WebSocket connection status
 * fields cleanly without changing `MessageViewModel` or `RoomEvent`.
 */

import type { AsyncRequestStatus, ThreadId, UserId } from "@/domain/thread";

export type MessageId = string;

export interface Message {
  readonly id: MessageId;
  readonly threadId: ThreadId;
  readonly senderId: UserId;
  readonly senderUsername: string;
  readonly content: string;
  readonly createdAt: string; // ISO-8601
}

/**
 * Emitted when a message is confirmed by REST (`201`) or WebSocket push (Slice 4).
 * Consumed by both Room (idempotent dedup merge) and Lobby (bump thread activity).
 */
export type RoomEvent = {
  readonly type: "message.confirmed";
  readonly threadId: ThreadId;
  readonly message: Message;
  readonly source: "rest" | "ws";
};

export interface RoomGateway {
  listMessages(
    threadId: ThreadId,
    abortSignal?: AbortSignal,
  ): Promise<ReadonlyArray<Message>>;
  createMessage(threadId: ThreadId, content: string): Promise<Message>;
}

export interface MessageViewModel {
  readonly id: MessageId;
  readonly senderId: UserId;
  readonly senderUsername: string;
  readonly isOwnMessage: boolean;
  readonly content: string;
  readonly createdAt: string;
}

export type RoomFeedState =
  | { readonly status: "loading" }
  | { readonly status: "ready" }
  | { readonly status: "forbidden"; readonly message: string }
  | { readonly status: "invalid"; readonly message: string }
  | { readonly status: "error"; readonly message: string };

export type SendMessageState =
  | { readonly status: "idle" }
  | { readonly status: "sending" }
  | { readonly status: "failed"; readonly message: string };

/** Pure derivation functions implemented in `model.ts` and checked at compile time. */
export interface RoomSelectors {
  selectMessageViewModels(
    messages: ReadonlyArray<Message>,
    currentUserId: UserId,
  ): ReadonlyArray<MessageViewModel>;
  selectRoomFeedState(status: AsyncRequestStatus): RoomFeedState;
  selectSendMessageState(status: AsyncRequestStatus): SendMessageState;
}

export interface RoomController {
  // --- READ ENDPOINTS ---
  readonly threadId: ThreadId;
  readonly messages: ReadonlyArray<MessageViewModel>;
  readonly feedState: RoomFeedState;
  readonly sendState: SendMessageState;

  // Explicit UI capability flags (Derived from state — UI never guesses)
  readonly canSendMessage: boolean;
  readonly isEmpty: boolean;

  // --- WRITE ENDPOINTS (Commands) ---
  /** Resolves `true` on success so the composer clears its draft; `false` preserves draft. */
  sendMessage(content: string): Promise<boolean>;
  clearSendError(): void;
  retryLoadMessages(): void;
}
