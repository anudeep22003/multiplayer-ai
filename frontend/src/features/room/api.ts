/**
 * Thread Room REST boundary — Zod validation, message endpoints, query keys, and
 * idempotent cache merge helper.
 *
 * Matches backend Go handlers in `backend/internal/handlers/threads/handler.go`:
 * - GET  /threads/{id}/messages -> 200 { messages: Message[] } (chronological)
 * - POST /threads/{id}/messages -> 201 { message: Message }    ({ content: string })
 */

import axios from "axios";
import { z } from "zod";
import { ApiError, api, toApiError } from "@/api/client";
import type { ThreadId } from "@/domain/thread";
import type { Message, RoomGateway } from "./contracts";

export const MessageSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  senderId: z.string().min(1),
  senderUsername: z.string().min(1),
  content: z.string(),
  createdAt: z.string().min(1),
});

export const ListMessagesResponseSchema = z.object({
  messages: z.array(MessageSchema),
});

export const CreateMessageResponseSchema = z.object({
  message: MessageSchema,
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
 * Deduplicating by `id` ensures REST 201 and Slice 4 WebSocket echoes never duplicate rows.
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
      const parsed = CreateMessageResponseSchema.safeParse(data);
      if (!parsed.success) {
        throw new ApiError(
          "invalid_response",
          "The messages service returned an invalid message response.",
        );
      }

      return parsed.data.message;
    } catch (cause) {
      throw toApiError(cause, "Could not send message.");
    }
  },
};
