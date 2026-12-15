/**
 * Pure TypeScript WebSocket client for per-thread real-time push (zero React imports).
 *
 * Matches backend Go WebSocket handlers in `backend/cmd/ws/main.go` and
 * `backend/internal/threads/messages.go`:
 * - Ticket:  `POST /threads/{id}/ws-ticket` -> `{ ticket, expiresAt }`
 * - Connect: `${VITE_WS_URL}?threadId=<uuid>&ticket=<hmac-ticket>`
 * - Heartbeat: `$default` route accepts `{"type":"ping"}` to stay under AWS API Gateway's
 *   10-minute idle disconnect timeout.
 * - Server -> Client push: `{ type: "user_message_created", threadId, message }`
 *
 * Abstraction purpose:
 * - Isolates raw `WebSocket` lifecycle, ticket fetching, Zod frame validation, heartbeat
 *   timers, and exponential-backoff reconnection behind `ThreadSocketGateway` so all timing
 *   and race conditions are unit-testable in Node without a real browser or server.
 */

import { z } from "zod";
import { ApiError } from "@/api/client";
import type { ThreadId } from "@/domain/thread";
import { VITE_WS_URL } from "@/lib/env";
import { MessageSchema, roomApi } from "./api";
import type {
  ServerThreadEvent,
  ThreadSocketGateway,
  ThreadSocketHandlers,
  ThreadSocketSubscription,
} from "./contracts";

const WS_READY_STATE_OPEN = 1;
const WS_NORMAL_CLOSURE = 1000;
const HEARTBEAT_PAYLOAD = JSON.stringify({ type: "ping" });

const DEFAULT_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000; // 5 min (< API Gateway 10 min idle limit)
const DEFAULT_RECONNECT_BASE_DELAY_MS = 1000;
const DEFAULT_RECONNECT_MAX_DELAY_MS = 16_000;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 5;

/** Minimal structural subset of browser `WebSocket` so unit tests can inject a lightweight fake. */
export interface WebSocketLike {
  readonly readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface ThreadSocketGatewayOptions {
  readonly baseUrl?: string;
  readonly heartbeatIntervalMs?: number;
  readonly reconnectBaseDelayMs?: number;
  readonly reconnectMaxDelayMs?: number;
  readonly maxReconnectAttempts?: number;
  readonly requestTicket?: (
    threadId: ThreadId,
    abortSignal?: AbortSignal,
  ) => Promise<string>;
  readonly createWebSocket?: (url: string) => WebSocketLike;
}

export const ServerThreadEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("user_message_created"),
    threadId: z.string().min(1),
    message: MessageSchema,
  }),
  z.object({
    type: z.literal("ai_stream_started"),
    threadId: z.string().min(1),
    messageId: z.string().min(1),
    model: z.string().min(1),
    createdAt: z.string().min(1),
  }),
  z.object({
    type: z.literal("ai_stream_chunk"),
    threadId: z.string().min(1),
    messageId: z.string().min(1),
    delta: z.string(),
    seq: z.number().int().positive(),
  }),
  z.object({
    type: z.literal("ai_stream_completed"),
    threadId: z.string().min(1),
    message: MessageSchema,
  }),
  z.object({
    type: z.literal("ai_stream_failed"),
    threadId: z.string().min(1),
    messageId: z.string().min(1),
    error: z.string().min(1),
  }),
  z.object({
    type: z.literal("thread_updated"),
    threadId: z.string().min(1),
    title: z.string().min(1),
  }),
]);

/** Appends `threadId` and short-lived `ticket` safely while preserving path segments like SST's `/$default`. */
export function buildSocketUrl(
  baseUrl: string,
  threadId: ThreadId,
  ticket: string,
): string {
  const url = new URL(baseUrl);
  url.searchParams.set("threadId", threadId);
  url.searchParams.set("ticket", ticket);
  return url.toString();
}

/** Parses and validates a raw WebSocket frame; returns `null` safely on malformed/unknown payloads. */
export function parseServerThreadEvent(
  rawData: unknown,
): ServerThreadEvent | null {
  if (typeof rawData !== "string") {
    return null;
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(rawData);
  } catch {
    return null;
  }

  const parsed = ServerThreadEventSchema.safeParse(decoded);
  return parsed.success ? parsed.data : null;
}

function wrapBrowserWebSocket(ws: WebSocket): WebSocketLike {
  const adapter: WebSocketLike = {
    get readyState() {
      return ws.readyState;
    },
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send(data) {
      ws.send(data);
    },
    close(code, reason) {
      ws.close(code, reason);
    },
  };

  ws.onopen = () => adapter.onopen?.();
  ws.onmessage = (event) => adapter.onmessage?.(event);
  ws.onerror = () => adapter.onerror?.();
  ws.onclose = () => adapter.onclose?.();

  return adapter;
}

/**
 * Classifies ticket errors that cannot recover via automatic reconnect backoff.
 *
 * Transient errors (network drops, 5xx/503) trigger exponential-backoff retries,
 * whereas auth/membership/validation failures (`401`/`403`/`400`) are terminal
 * and settle immediately into `"disconnected"` to avoid pointless retry loops.
 */
function isTerminalTicketError(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) {
    return false;
  }

  return (
    cause.code === "unauthorized" ||
    cause.code === "forbidden" ||
    cause.code === "invalid_input"
  );
}

export function createThreadSocketGateway(
  options: ThreadSocketGatewayOptions = {},
): ThreadSocketGateway {
  const baseUrl = "baseUrl" in options ? options.baseUrl : VITE_WS_URL;
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const reconnectBaseDelayMs =
    options.reconnectBaseDelayMs ?? DEFAULT_RECONNECT_BASE_DELAY_MS;
  const reconnectMaxDelayMs =
    options.reconnectMaxDelayMs ?? DEFAULT_RECONNECT_MAX_DELAY_MS;
  const maxReconnectAttempts =
    options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS;
  const requestTicket =
    options.requestTicket ??
    ((threadId: ThreadId, abortSignal?: AbortSignal) =>
      roomApi.requestWSTicket(threadId, abortSignal));
  const createWebSocket =
    options.createWebSocket ??
    ((url: string) => wrapBrowserWebSocket(new WebSocket(url)));

  return {
    connect(
      params: { readonly threadId: ThreadId },
      handlers: ThreadSocketHandlers,
    ): ThreadSocketSubscription {
      if (!baseUrl) {
        handlers.onStatusChange("disabled");
        return {
          close() {},
          reconnect() {},
        };
      }

      const wsBaseUrl = baseUrl;
      let activeSocket: WebSocketLike | null = null;
      let activeTicketAbort: AbortController | null = null;
      let heartbeatTimer: ReturnType<typeof globalThis.setInterval> | null =
        null;
      let reconnectTimer: ReturnType<typeof globalThis.setTimeout> | null =
        null;
      let openAttemptSeq = 0;
      let reconnectAttempt = 0;
      let needsResyncOnOpen = false;
      let closedByClient = false;

      function stopHeartbeat() {
        if (heartbeatTimer !== null) {
          globalThis.clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
      }

      function clearReconnectTimer() {
        if (reconnectTimer !== null) {
          globalThis.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
      }

      function abortTicketRequest() {
        if (activeTicketAbort !== null) {
          activeTicketAbort.abort();
          activeTicketAbort = null;
        }
      }

      function startHeartbeat() {
        stopHeartbeat();
        heartbeatTimer = globalThis.setInterval(() => {
          if (activeSocket?.readyState === WS_READY_STATE_OPEN) {
            activeSocket.send(HEARTBEAT_PAYLOAD);
          }
        }, heartbeatIntervalMs);
      }

      function detachAndCloseSocket(code?: number, reason?: string) {
        if (!activeSocket) {
          return;
        }

        // Detach handlers before closing so an asynchronous `onclose` from a replaced
        // or intentionally closed socket never triggers a stale reconnect attempt.
        const socket = activeSocket;
        activeSocket = null;
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close(code, reason);
      }

      function scheduleReconnectOrDisconnect() {
        stopHeartbeat();
        if (closedByClient) {
          return;
        }

        if (reconnectAttempt >= maxReconnectAttempts) {
          handlers.onStatusChange("disconnected");
          return;
        }

        const delayMs = Math.min(
          reconnectBaseDelayMs * 2 ** reconnectAttempt,
          reconnectMaxDelayMs,
        );
        reconnectAttempt += 1;
        needsResyncOnOpen = true;
        handlers.onStatusChange("reconnecting");

        clearReconnectTimer();
        reconnectTimer = globalThis.setTimeout(() => {
          reconnectTimer = null;
          void openSocket();
        }, delayMs);
      }

      /**
       * Requests a fresh WS ticket and opens a new WebSocket connection.
       *
       * Concurrency / staleness guards across the `await requestTicket(...)` boundary:
       * - `attemptSeq` captures this invocation's generation from `openAttemptSeq`.
       *   If `close()` or a newer `reconnect()`/`openSocket()` runs while the ticket
       *   request is in flight, `openAttemptSeq` advances and this call exits early
       *   without opening a zombie socket or scheduling a duplicate retry.
       * - `ticketAbort` is this invocation's local `AbortController`, stored in the
       *   shared `activeTicketAbort` slot so `close()`/`reconnect()` can cancel it.
       *   In `finally`, we only clear `activeTicketAbort` if it still points to our
       *   own `ticketAbort` so a superseded attempt never wipes a newer attempt's controller.
       */
      async function openSocket() {
        if (closedByClient) {
          return;
        }

        const attemptSeq = ++openAttemptSeq;
        abortTicketRequest();
        detachAndCloseSocket();
        handlers.onStatusChange(
          reconnectAttempt > 0 ? "reconnecting" : "connecting",
        );

        const ticketAbort = new AbortController();
        activeTicketAbort = ticketAbort;

        let ticket: string;
        try {
          ticket = await requestTicket(params.threadId, ticketAbort.signal);
        } catch (cause) {
          if (closedByClient || attemptSeq !== openAttemptSeq) {
            return;
          }

          if (isTerminalTicketError(cause)) {
            stopHeartbeat();
            clearReconnectTimer();
            handlers.onStatusChange("disconnected");
            return;
          }

          scheduleReconnectOrDisconnect();
          return;
        } finally {
          if (activeTicketAbort === ticketAbort) {
            activeTicketAbort = null;
          }
        }

        if (closedByClient || attemptSeq !== openAttemptSeq) {
          return;
        }

        const socketUrl = buildSocketUrl(wsBaseUrl, params.threadId, ticket);
        let socket: WebSocketLike;
        try {
          socket = createWebSocket(socketUrl);
        } catch {
          scheduleReconnectOrDisconnect();
          return;
        }

        // `activeSocket` is the mutable pointer to whichever socket is currently live,
        // while `socket` is this call's immutable local reference to the same instance.
        // Callbacks attach to `socket` (non-null) and check `activeSocket !== socket`
        // so any late queued event from a closed or replaced socket safely no-ops.
        activeSocket = socket;

        socket.onopen = () => {
          if (closedByClient || activeSocket !== socket) {
            return;
          }

          const shouldResync = needsResyncOnOpen;
          reconnectAttempt = 0;
          needsResyncOnOpen = false;
          handlers.onStatusChange("connected");
          startHeartbeat();

          if (shouldResync) {
            handlers.onReconnected();
          }
        };

        socket.onmessage = (event) => {
          if (closedByClient || activeSocket !== socket) {
            return;
          }

          const parsed = parseServerThreadEvent(event.data);
          if (!parsed || parsed.threadId !== params.threadId) {
            return;
          }

          handlers.onEvent(parsed);
        };

        // Browsers always follow `onerror` with `onclose`; reconnect handling lives in `onclose`.
        socket.onerror = () => {};

        socket.onclose = () => {
          if (activeSocket !== socket) {
            return;
          }

          activeSocket = null;
          scheduleReconnectOrDisconnect();
        };
      }

      void openSocket();

      return {
        close() {
          closedByClient = true;
          openAttemptSeq += 1;
          abortTicketRequest();
          stopHeartbeat();
          clearReconnectTimer();
          detachAndCloseSocket(WS_NORMAL_CLOSURE, "client_closed");
          handlers.onStatusChange("disconnected");
        },

        reconnect() {
          if (closedByClient) {
            return;
          }

          openAttemptSeq += 1;
          abortTicketRequest();
          stopHeartbeat();
          clearReconnectTimer();
          reconnectAttempt = 0;
          needsResyncOnOpen = true;
          void openSocket();
        },
      };
    },
  };
}

/** Production WebSocket gateway bound to `VITE_WS_URL`. */
export const threadSocketGateway = createThreadSocketGateway();
