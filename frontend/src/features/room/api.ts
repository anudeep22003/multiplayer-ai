/**
 * Thread Room REST boundary — Zod validation, message endpoints, and query keys.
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
import type { Message, RoomGateway } from "./contracts";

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
