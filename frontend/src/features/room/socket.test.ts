import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import type { Message, SocketConnectionStatus } from "./contracts";
import {
  buildSocketUrl,
  createThreadSocketGateway,
  parseServerThreadEvent,
  type WebSocketLike,
} from "./socket";

class FakeWebSocket implements WebSocketLike {
  readonly url: string;
  readyState = 0; // CONNECTING
  sent: string[] = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.readyState = 3; // CLOSED
    this.closeCalls.push({ code, reason });
  }

  simulateOpen() {
    this.readyState = 1; // OPEN
    this.onopen?.();
  }

  simulateMessage(data: unknown) {
    this.onmessage?.({ data });
  }

  simulateClose() {
    this.readyState = 3; // CLOSED
    this.onclose?.();
  }
}

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    threadId: "t-1",
    role: "user",
    senderId: "u-2",
    senderUsername: "bob",
    model: null,
    status: "complete",
    seq: 0,
    content: "live hello",
    createdAt: "2026-12-01T12:00:00Z",
    ...overrides,
  };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("room socket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("buildSocketUrl preserves /$default path and appends threadId and ticket", () => {
    const url = buildSocketUrl(
      "wss://abc.execute-api.us-east-2.amazonaws.com/$default",
      "thread-123",
      "v1.payload.sig",
    );

    expect(url).toBe(
      "wss://abc.execute-api.us-east-2.amazonaws.com/$default?threadId=thread-123&ticket=v1.payload.sig",
    );
  });

  it("parseServerThreadEvent accepts valid user_message_created and returns null for malformed frames", () => {
    const msg = makeMessage();
    const raw = JSON.stringify({
      type: "user_message_created",
      threadId: "t-1",
      message: msg,
    });

    expect(parseServerThreadEvent(raw)).toEqual({
      type: "user_message_created",
      threadId: "t-1",
      message: msg,
    });
    expect(parseServerThreadEvent("{not-json")).toBeNull();
    expect(
      parseServerThreadEvent(JSON.stringify({ type: "unknown" })),
    ).toBeNull();
    expect(parseServerThreadEvent(123)).toBeNull();
  });

  it("parseServerThreadEvent accepts thread_updated frames and rejects empty titles", () => {
    expect(
      parseServerThreadEvent(
        JSON.stringify({
          type: "thread_updated",
          threadId: "t-1",
          title: "Sprint Planning",
        }),
      ),
    ).toEqual({
      type: "thread_updated",
      threadId: "t-1",
      title: "Sprint Planning",
    });

    expect(
      parseServerThreadEvent(
        JSON.stringify({
          type: "thread_updated",
          threadId: "t-1",
          title: "",
        }),
      ),
    ).toBeNull();
  });

  it("parseServerThreadEvent accepts all AI stream frame variants and rejects invalid ones", () => {
    const started = {
      type: "ai_stream_started" as const,
      threadId: "t-1",
      messageId: "ai-1",
      model: "mock-v1",
      createdAt: "2026-12-01T12:00:00Z",
    };
    const chunk = {
      type: "ai_stream_chunk" as const,
      threadId: "t-1",
      messageId: "ai-1",
      delta: "Hello ",
      seq: 1,
    };
    const completed = {
      type: "ai_stream_completed" as const,
      threadId: "t-1",
      message: makeMessage({
        id: "ai-1",
        role: "assistant",
        senderId: null,
        senderUsername: null,
        model: "mock-v1",
        status: "complete",
        seq: 1,
        content: "Hello ",
      }),
    };
    const failed = {
      type: "ai_stream_failed" as const,
      threadId: "t-1",
      messageId: "ai-1",
      error: "AI response generation failed",
    };

    expect(parseServerThreadEvent(JSON.stringify(started))).toEqual(started);
    expect(parseServerThreadEvent(JSON.stringify(chunk))).toEqual(chunk);
    expect(parseServerThreadEvent(JSON.stringify(completed))).toEqual(
      completed,
    );
    expect(parseServerThreadEvent(JSON.stringify(failed))).toEqual(failed);

    expect(
      parseServerThreadEvent(
        JSON.stringify({ ...chunk, seq: 0 }), // seq must be positive
      ),
    ).toBeNull();
  });

  it("reports disabled and returns a no-op subscription when baseUrl is unset", () => {
    const requestTicket = vi.fn();
    const gateway = createThreadSocketGateway({
      baseUrl: undefined,
      requestTicket,
    });
    const onStatusChange = vi.fn();

    const sub = gateway.connect(
      { threadId: "t-1" },
      { onStatusChange, onEvent: vi.fn(), onReconnected: vi.fn() },
    );
    sub.reconnect();
    sub.close();

    expect(requestTicket).not.toHaveBeenCalled();
    expect(onStatusChange).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenCalledWith("disabled");
  });

  it("fetches a ticket, delivers matching thread events, and ignores mismatched threadId or malformed frames", async () => {
    const sockets: FakeWebSocket[] = [];
    const requestTicket = vi.fn().mockResolvedValue("ticket-1");
    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
      requestTicket,
      createWebSocket: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const statuses: SocketConnectionStatus[] = [];
    const onEvent = vi.fn();
    const onReconnected = vi.fn();

    const sub = gateway.connect(
      { threadId: "t-1" },
      {
        onStatusChange: (s) => statuses.push(s),
        onEvent,
        onReconnected,
      },
    );

    expect(statuses).toEqual(["connecting"]);
    expect(requestTicket).toHaveBeenCalledWith("t-1", expect.any(AbortSignal));

    await flushMicrotasks();

    expect(sockets[0]?.url).toBe(
      "wss://example.com/$default?threadId=t-1&ticket=ticket-1",
    );

    sockets[0]?.simulateOpen();
    expect(statuses).toEqual(["connecting", "connected"]);
    expect(onReconnected).not.toHaveBeenCalled();

    // Ignored: malformed JSON and wrong threadId
    sockets[0]?.simulateMessage("bad json");
    sockets[0]?.simulateMessage(
      JSON.stringify({
        type: "user_message_created",
        threadId: "t-other",
        message: makeMessage({ threadId: "t-other" }),
      }),
    );

    // Delivered: matching threadId
    const validMsg = makeMessage({ id: "m-99", threadId: "t-1" });
    sockets[0]?.simulateMessage(
      JSON.stringify({
        type: "user_message_created",
        threadId: "t-1",
        message: validMsg,
      }),
    );

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith({
      type: "user_message_created",
      threadId: "t-1",
      message: validMsg,
    });

    sub.close();
  });

  it("sends periodic $default ping heartbeats while connected and stops on close", async () => {
    const sockets: FakeWebSocket[] = [];
    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
      heartbeatIntervalMs: 30_000,
      requestTicket: vi.fn().mockResolvedValue("ticket-1"),
      createWebSocket: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const sub = gateway.connect(
      { threadId: "t-1" },
      { onStatusChange: vi.fn(), onEvent: vi.fn(), onReconnected: vi.fn() },
    );

    await flushMicrotasks();

    sockets[0]?.simulateOpen();
    vi.advanceTimersByTime(65_000);
    expect(sockets[0]?.sent).toEqual([
      JSON.stringify({ type: "ping" }),
      JSON.stringify({ type: "ping" }),
    ]);

    sub.close();
    vi.advanceTimersByTime(60_000);
    expect(sockets[0]?.sent).toHaveLength(2);
    expect(sockets[0]?.closeCalls).toEqual([
      { code: 1000, reason: "client_closed" },
    ]);
  });

  it("fetches a fresh ticket on automatic backoff reconnect and manual reconnect", async () => {
    const sockets: FakeWebSocket[] = [];
    let ticketNum = 0;
    const requestTicket = vi.fn(async () => `ticket-${++ticketNum}`);
    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
      reconnectBaseDelayMs: 1000,
      reconnectMaxDelayMs: 4000,
      maxReconnectAttempts: 2,
      requestTicket,
      createWebSocket: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const statuses: SocketConnectionStatus[] = [];
    const onReconnected = vi.fn();

    const sub = gateway.connect(
      { threadId: "t-1" },
      {
        onStatusChange: (s) => statuses.push(s),
        onEvent: vi.fn(),
        onReconnected,
      },
    );

    await flushMicrotasks();
    expect(sockets[0]?.url).toContain("ticket=ticket-1");
    sockets[0]?.simulateOpen();

    // Unexpected drop -> schedules attempt 1 after 1000ms
    sockets[0]?.simulateClose();
    expect(statuses.at(-1)).toBe("reconnecting");

    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]?.url).toContain("ticket=ticket-2");

    // Attempt 1 recovers -> connected + onReconnected fired
    sockets[1]?.simulateOpen();
    expect(statuses.at(-1)).toBe("connected");
    expect(onReconnected).toHaveBeenCalledTimes(1);

    // Drop again and fail both attempts -> settles into "disconnected"
    sockets[1]?.simulateClose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets[2]?.url).toContain("ticket=ticket-3");
    sockets[2]?.simulateClose();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sockets[3]?.url).toContain("ticket=ticket-4");
    sockets[3]?.simulateClose();

    expect(statuses.at(-1)).toBe("disconnected");
    expect(sockets).toHaveLength(4);

    // Manual reconnect resets attempts and requests a fresh ticket
    sub.reconnect();
    await flushMicrotasks();
    expect(sockets).toHaveLength(5);
    expect(sockets[4]?.url).toContain("ticket=ticket-5");
    sockets[4]?.simulateOpen();
    expect(statuses.at(-1)).toBe("connected");
    expect(onReconnected).toHaveBeenCalledTimes(2);

    sub.close();
  });

  it("retries transient ticket failures with backoff and stops immediately on terminal auth errors", async () => {
    const sockets: FakeWebSocket[] = [];
    const requestTicket = vi
      .fn()
      .mockRejectedValueOnce(new ApiError("network", "offline"))
      .mockResolvedValueOnce("ticket-recovered")
      .mockRejectedValueOnce(new ApiError("forbidden", "not allowed", 403));

    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
      reconnectBaseDelayMs: 500,
      maxReconnectAttempts: 3,
      requestTicket,
      createWebSocket: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const statuses: SocketConnectionStatus[] = [];
    const sub = gateway.connect(
      { threadId: "t-1" },
      {
        onStatusChange: (s) => statuses.push(s),
        onEvent: vi.fn(),
        onReconnected: vi.fn(),
      },
    );

    // First attempt hits transient network error -> enters reconnecting backoff
    await flushMicrotasks();
    expect(sockets).toHaveLength(0);
    expect(statuses.at(-1)).toBe("reconnecting");

    // Backoff succeeds -> socket opens with recovered ticket
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.url).toContain("ticket=ticket-recovered");
    sockets[0]?.simulateOpen();

    // Subsequent manual reconnect hits 403 forbidden -> stops immediately without retrying
    sub.reconnect();
    await flushMicrotasks();
    expect(statuses.at(-1)).toBe("disconnected");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requestTicket).toHaveBeenCalledTimes(3);

    sub.close();
  });

  it("aborts and discards in-flight ticket requests on close and manual reconnect", async () => {
    const sockets: FakeWebSocket[] = [];
    const pending: Array<{
      signal: AbortSignal | undefined;
      resolve: (ticket: string) => void;
    }> = [];

    const requestTicket = vi.fn(
      (_threadId: string, abortSignal?: AbortSignal) =>
        new Promise<string>((resolve) => {
          pending.push({ signal: abortSignal, resolve });
        }),
    );

    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
      reconnectBaseDelayMs: 500,
      requestTicket,
      createWebSocket: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const sub = gateway.connect(
      { threadId: "t-1" },
      { onStatusChange: vi.fn(), onEvent: vi.fn(), onReconnected: vi.fn() },
    );

    expect(pending).toHaveLength(1);
    expect(pending[0]?.signal?.aborted).toBe(false);

    // Manual reconnect aborts attempt 1 and starts attempt 2
    sub.reconnect();
    expect(pending[0]?.signal?.aborted).toBe(true);
    expect(pending).toHaveLength(2);

    // Even if attempt 1 resolves out of order, it must be ignored
    pending[0]?.resolve("stale-ticket-1");
    await flushMicrotasks();
    expect(sockets).toHaveLength(0);

    // Closing aborts attempt 2 and ignores its late resolution
    sub.close();
    expect(pending[1]?.signal?.aborted).toBe(true);
    pending[1]?.resolve("stale-ticket-2");
    await flushMicrotasks();
    vi.advanceTimersByTime(10_000);

    expect(sockets).toHaveLength(0);
  });
});
