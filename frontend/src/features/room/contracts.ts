/**
 * Single source of truth for the Thread Room feature contract (Slices 3 & 4).
 *
 * Covers REST message reads/writes plus live per-thread WebSocket push,
 * heartbeat, reconnect, and resync events.
 */

import type { AsyncRequestStatus, ThreadId, UserId } from "@/domain/thread";

export type MessageId = string;
export type MessageRole = "user" | "assistant";
export type MessageStatus = "streaming" | "complete" | "failed";

export interface Message {
  readonly id: MessageId;
  readonly threadId: ThreadId;
  readonly role: MessageRole;
  readonly senderId: UserId | null;
  readonly senderUsername: string | null;
  readonly model: string | null;
  readonly status: MessageStatus;
  readonly seq: number;
  readonly content: string;
  readonly createdAt: string; // ISO-8601
}

export type SocketConnectionStatus =
  | "disabled" // VITE_WS_URL unset (REST-only local dev)
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting";

/** Discriminated union of server-to-client WebSocket frames. */
export type ServerThreadEvent =
  | {
      readonly type: "user_message_created";
      readonly threadId: ThreadId;
      readonly message: Message;
    }
  | {
      readonly type: "ai_stream_started";
      readonly threadId: ThreadId;
      readonly messageId: MessageId;
      readonly model: string;
      readonly createdAt: string;
    }
  | {
      readonly type: "ai_stream_chunk";
      readonly threadId: ThreadId;
      readonly messageId: MessageId;
      readonly delta: string;
      readonly seq: number;
    }
  | {
      readonly type: "ai_stream_completed";
      readonly threadId: ThreadId;
      readonly message: Message;
    }
  | {
      readonly type: "ai_stream_failed";
      readonly threadId: ThreadId;
      readonly messageId: MessageId;
      readonly error: string;
    }
  | {
      readonly type: "thread_updated";
      readonly threadId: ThreadId;
      readonly title: string;
    };

/**
 * Domain events emitted by Room and its WebSocket subscription:
 * - `message.confirmed`: consumed by Room (idempotent dedup merge) and Lobby (bump thread order).
 * - `ai.stream.started`: inserts/dedups a streaming assistant placeholder from REST 202 or WS.
 * - `ai.stream.chunk`: appends delta when `seq > message.seq`.
 * - `ai.stream.failed`: marks an active streaming assistant message as failed.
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
      readonly type: "ai.stream.started";
      readonly threadId: ThreadId;
      readonly message: Message;
      readonly source: "rest" | "ws";
    }
  | {
      readonly type: "ai.stream.chunk";
      readonly threadId: ThreadId;
      readonly messageId: MessageId;
      readonly delta: string;
      readonly seq: number;
    }
  | {
      readonly type: "ai.stream.failed";
      readonly threadId: ThreadId;
      readonly messageId: MessageId;
      readonly error: string;
    }
  | {
      readonly type: "thread.updated";
      readonly threadId: ThreadId;
      readonly title: string;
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
  triggerAI(threadId: ThreadId): Promise<Message>;
  requestWSTicket(
    threadId: ThreadId,
    abortSignal?: AbortSignal,
  ): Promise<string>;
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
    params: { readonly threadId: ThreadId },
    handlers: ThreadSocketHandlers,
  ): ThreadSocketSubscription;
}

export interface MessageViewModel {
  readonly id: MessageId;
  readonly role: MessageRole;
  readonly senderLabel: string;
  readonly model: string | null;
  readonly status: MessageStatus;
  readonly isOwnMessage: boolean;
  readonly isAssistant: boolean;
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

export type TriggerAIState =
  | { readonly status: "idle" }
  | { readonly status: "triggering" }
  | { readonly status: "failed"; readonly message: string };

/** Pure derivation functions implemented in `model.ts` and checked at compile time. */
export interface RoomSelectors {
  selectMessageViewModels(
    messages: ReadonlyArray<Message>,
    currentUserId: UserId,
  ): ReadonlyArray<MessageViewModel>;
  selectRoomFeedState(status: AsyncRequestStatus): RoomFeedState;
  selectSendMessageState(status: AsyncRequestStatus): SendMessageState;
  selectTriggerAIState(status: AsyncRequestStatus): TriggerAIState;
  selectIsAIGenerating(
    messages: ReadonlyArray<Message>,
    triggerState: TriggerAIState,
  ): boolean;
  selectHasUnansweredUserMessage(messages: ReadonlyArray<Message>): boolean;
}

export interface RoomController {
  // --- READ ENDPOINTS ---
  readonly threadId: ThreadId;
  readonly messages: ReadonlyArray<MessageViewModel>;
  readonly feedState: RoomFeedState;
  readonly sendState: SendMessageState;
  readonly triggerAIState: TriggerAIState;
  readonly connectionStatus: SocketConnectionStatus;

  // Explicit UI capability flags (Derived from state — UI never guesses)
  readonly canSendMessage: boolean;
  readonly canTriggerAI: boolean;
  readonly isAIGenerating: boolean;
  readonly canReconnect: boolean;
  readonly isEmpty: boolean;

  // --- WRITE ENDPOINTS (Commands) ---
  /** Resolves `true` on success so the composer clears its draft; `false` preserves draft. */
  sendMessage(content: string): Promise<boolean>;
  triggerAI(): Promise<void>;
  clearSendError(): void;
  clearTriggerAIError(): void;
  retryLoadMessages(): void;
  reconnectSocket(): void;
}
