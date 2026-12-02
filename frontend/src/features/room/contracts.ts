/**
 * Single source of truth for the Thread Room feature contract (Slices 3 & 4).
 *
 * Covers REST message reads/writes plus live per-thread WebSocket push,
 * heartbeat, reconnect, and resync events.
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

export type SocketConnectionStatus =
  | "disabled" // VITE_WS_URL unset (REST-only local dev)
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting";

/** Discriminated union of server-to-client WebSocket frames (Steps 4–5 add AI stream variants). */
export type ServerThreadEvent = {
  readonly type: "user_message_created";
  readonly threadId: ThreadId;
  readonly message: Message;
};

/**
 * Domain events emitted by Room and its WebSocket subscription:
 * - `message.confirmed`: consumed by Room (idempotent dedup merge) and Lobby (bump thread order).
 * - `socket.reconnected`: consumed by Room to invalidate/resync messages missed while offline.
 */
export type RoomEvent =
  | {
      readonly type: "message.confirmed";
      readonly threadId: ThreadId;
      readonly message: Message;
      readonly source: "rest" | "ws";
    }
  | {
      readonly type: "socket.reconnected";
      readonly threadId: ThreadId;
    };

export interface RoomGateway {
  listMessages(
    threadId: ThreadId,
    abortSignal?: AbortSignal,
  ): Promise<ReadonlyArray<Message>>;
  createMessage(threadId: ThreadId, content: string): Promise<Message>;
}

export interface ThreadSocketSubscription {
  close(): void;
  reconnect(): void;
}

export interface ThreadSocketHandlers {
  onStatusChange(status: SocketConnectionStatus): void;
  onEvent(event: ServerThreadEvent): void;
  onReconnected(): void;
}

export interface ThreadSocketGateway {
  connect(
    params: { readonly threadId: ThreadId; readonly userId: UserId },
    handlers: ThreadSocketHandlers,
  ): ThreadSocketSubscription;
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
  readonly connectionStatus: SocketConnectionStatus;

  // Explicit UI capability flags (Derived from state — UI never guesses)
  readonly canSendMessage: boolean;
  readonly canReconnect: boolean;
  readonly isEmpty: boolean;

  // --- WRITE ENDPOINTS (Commands) ---
  /** Resolves `true` on success so the composer clears its draft; `false` preserves draft. */
  sendMessage(content: string): Promise<boolean>;
  clearSendError(): void;
  retryLoadMessages(): void;
  reconnectSocket(): void;
}
