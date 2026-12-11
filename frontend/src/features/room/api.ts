/**
 * Thread Room REST boundary — Zod validation, message endpoints, query keys, and
 * idempotent cache merge / AI stream state helpers.
 *
 * Matches backend Go handlers in `backend/internal/handlers/threads/handler.go`:
 * - GET  /threads/{id}/messages  -> 200 { messages: Message[] } (chronological)
 * - POST /threads/{id}/messages  -> 201 { message: Message }    ({ content: string })
 * - POST /threads/{id}/ai        -> 202 { message: Message }    (409 if already generating)
 * - POST /threads/{id}/ws-ticket -> 200 { ticket: string, expiresAt: string }
 */

import axios from "axios";
import { z } from "zod";
import { ApiError, api, toApiError } from "@/api/client";
import type { ThreadId } from "@/domain/thread";
import type { Message, MessageId, RoomGateway } from "./contracts";

export const MessageSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  role: z.enum(["user", "assistant"]),
  senderId: z.string().min(1).nullable(),
  senderUsername: z.string().nullable(),
  model: z.string().nullable(),
  status: z.enum(["streaming", "complete", "failed"]),
  seq: z.number().int().nonnegative(),
  content: z.string(),
  createdAt: z.string().min(1),
});

export const ListMessagesResponseSchema = z.object({
  messages: z.array(MessageSchema),
});

export const MessageEnvelopeSchema = z.object({
  message: MessageSchema,
});

export const WSTicketResponseSchema = z.object({
  ticket: z.string().min(1),
  expiresAt: z.string().min(1),
});

export const roomQueryKeys = {
  messages: (threadId: ThreadId) => ["messages", threadId] as const,
};

export function parseMessage(data: unknown): Message {
  const parsed = MessageSchema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(
      "invalid_response",
      "The messages service returned an invalid message response.",
    );
  }

  return parsed.data;
}

export function parseMessageList(data: unknown): ReadonlyArray<Message> {
  const parsed = ListMessagesResponseSchema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(
      "invalid_response",
      "The messages service returned an invalid message list.",
    );
  }

  return parsed.data.messages;
}

function parseMessageEnvelope(data: unknown): Message {
  const parsed = MessageEnvelopeSchema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(
      "invalid_response",
      "The messages service returned an invalid message response.",
    );
  }

  return parsed.data.message;
}

export function parseWSTicketResponse(data: unknown): string {
  const parsed = WSTicketResponseSchema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(
      "invalid_response",
      "The WebSocket ticket service returned an invalid response.",
    );
  }

  return parsed.data.ticket;
}

function compareMessagesAsc(a: Message, b: Message): number {
  const timeA = Date.parse(a.createdAt);
  const timeB = Date.parse(b.createdAt);

  if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
    return timeA - timeB;
  }

  if (a.createdAt !== b.createdAt) {
    return a.createdAt.localeCompare(b.createdAt);
  }

  // Matches Postgres index `idx_messages_thread_created (thread_id, created_at ASC, id ASC)`.
  return a.id.localeCompare(b.id);
}

/**
 * Pure TanStack Query cache helper: idempotently merges `incoming` by `id` and
 * keeps messages sorted chronologically (`createdAt ASC, id ASC`).
 * Deduplicating by `id` ensures REST 201 and WebSocket echoes never duplicate rows.
 */
export function mergeMessageInList(
  existing: ReadonlyArray<Message> | undefined,
  incoming: Message,
): ReadonlyArray<Message> {
  const withoutIncoming = (existing ?? []).filter(
    (message) => message.id !== incoming.id,
  );

  return [...withoutIncoming, incoming].sort(compareMessagesAsc);
}

/**
 * Inserts a newly started streaming assistant row or deduplicates across REST `202`
 * and WebSocket `ai_stream_started` without overwriting already-received chunks
 * or regressing terminal (`complete` / `failed`) status.
 */
export function upsertStreamingMessage(
  existing: ReadonlyArray<Message> | undefined,
  incoming: Message,
): ReadonlyArray<Message> {
  const list = existing ?? [];
  const current = list.find((message) => message.id === incoming.id);
  if (!current) {
    return [...list, incoming].sort(compareMessagesAsc);
  }

  if (current.status !== "streaming") {
    return list;
  }

  const merged: Message = {
    ...incoming,
    content: current.seq > incoming.seq ? current.content : incoming.content,
    seq: Math.max(current.seq, incoming.seq),
  };
  return list.map((message) => (message.id === incoming.id ? merged : message));
}

/**
 * Appends a streamed token delta onto a `streaming` assistant message only when
 * `chunk.seq === current.seq + 1` (preventing broken text when a chunk is missed
 * across a refresh or reconnect until `ai_stream_completed` self-heals the row).
 */
export function applyStreamChunk(
  existing: ReadonlyArray<Message> | undefined,
  chunk: {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly delta: string;
    readonly seq: number;
  },
): ReadonlyArray<Message> {
  const list = existing ?? [];
  const current = list.find((message) => message.id === chunk.messageId);
  if (!current) {
    // Only seed content if chunk 1 beat `ai_stream_started`; otherwise keep a blank
    // `"Thinking…"` placeholder until `ai_stream_completed` delivers full text.
    const isInitialChunk = chunk.seq === 1;
    const placeholder: Message = {
      id: chunk.messageId,
      threadId: chunk.threadId,
      role: "assistant",
      senderId: null,
      senderUsername: null,
      model: null,
      status: "streaming",
      seq: isInitialChunk ? 1 : 0,
      content: isInitialChunk ? chunk.delta : "",
      createdAt: new Date().toISOString(),
    };
    return [...list, placeholder].sort(compareMessagesAsc);
  }

  if (current.status !== "streaming" || chunk.seq !== current.seq + 1) {
    return list;
  }

  const updated: Message = {
    ...current,
    content: current.content + chunk.delta,
    seq: chunk.seq,
  };
  return list.map((message) =>
    message.id === chunk.messageId ? updated : message,
  );
}

/** Transitions a `streaming` message to `failed` (never regresses `complete` rows). */
export function markStreamFailed(
  existing: ReadonlyArray<Message> | undefined,
  messageId: MessageId,
): ReadonlyArray<Message> {
  const list = existing ?? [];
  const current = list.find((message) => message.id === messageId);
  if (!current) {
    return list;
  }
  if (current.status !== "streaming") {
    return list;
  }

  const updated: Message = { ...current, status: "failed" };
  return list.map((message) => (message.id === messageId ? updated : message));
}

/**
 * Reconciles a REST `GET /threads/{id}/messages` snapshot against the live query cache.
 *
 * Prevents an in-flight or reconnect fetch from regressing an actively streaming
 * assistant row back to an older Postgres snapshot (`seq: 0` in Step 4 or an older
 * 2s checkpoint in Step 5), while always accepting terminal (`complete` / `failed`)
 * or higher-`seq` server rows.
 */
export function reconcileFetchedMessages(
  cached: ReadonlyArray<Message> | undefined,
  fetched: ReadonlyArray<Message>,
): ReadonlyArray<Message> {
  if (!cached || cached.length === 0) {
    return fetched;
  }

  const cachedById = new Map(cached.map((message) => [message.id, message]));
  const fetchedIds = new Set<MessageId>();

  const reconciled = fetched.map((serverMsg) => {
    fetchedIds.add(serverMsg.id);
    const localMsg = cachedById.get(serverMsg.id);
    if (
      localMsg &&
      serverMsg.status === "streaming" &&
      localMsg.status === "streaming" &&
      localMsg.seq > serverMsg.seq
    ) {
      return localMsg;
    }
    return serverMsg;
  });

  // Preserve in-flight streaming assistant messages absent from an older pre-insert snapshot.
  let preservedMissingStreaming = false;
  for (const localMsg of cached) {
    if (localMsg.status === "streaming" && !fetchedIds.has(localMsg.id)) {
      reconciled.push(localMsg);
      preservedMissingStreaming = true;
    }
  }

  return preservedMissingStreaming
    ? reconciled.sort(compareMessagesAsc)
    : reconciled;
}

/** Production HTTP implementation of `RoomGateway` backed by `src/api/client.ts`. */
export const roomApi: RoomGateway = {
  async listMessages(
    threadId: ThreadId,
    abortSignal?: AbortSignal,
  ): Promise<ReadonlyArray<Message>> {
    try {
      const { data } = await api.get<unknown>(
        `/threads/${encodeURIComponent(threadId)}/messages`,
        { signal: abortSignal },
      );
      return parseMessageList(data);
    } catch (cause) {
      if (axios.isCancel(cause)) {
        throw cause;
      }

      throw toApiError(cause, "Could not load messages.");
    }
  },

  async createMessage(threadId: ThreadId, content: string): Promise<Message> {
    try {
      const { data } = await api.post<unknown>(
        `/threads/${encodeURIComponent(threadId)}/messages`,
        { content },
      );
      return parseMessageEnvelope(data);
    } catch (cause) {
      throw toApiError(cause, "Could not send message.");
    }
  },

  async triggerAI(threadId: ThreadId): Promise<Message> {
    try {
      const { data } = await api.post<unknown>(
        `/threads/${encodeURIComponent(threadId)}/ai`,
      );
      return parseMessageEnvelope(data);
    } catch (cause) {
      throw toApiError(cause, "Could not start AI response.");
    }
  },

  async requestWSTicket(
    threadId: ThreadId,
    abortSignal?: AbortSignal,
  ): Promise<string> {
    try {
      const { data } = await api.post<unknown>(
        `/threads/${encodeURIComponent(threadId)}/ws-ticket`,
        undefined,
        { signal: abortSignal },
      );
      return parseWSTicketResponse(data);
    } catch (cause) {
      if (axios.isCancel(cause)) {
        throw cause;
      }

      throw toApiError(cause, "Could not authorize live connection.");
    }
  },
};
