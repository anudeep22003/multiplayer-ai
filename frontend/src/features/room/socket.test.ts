import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("room socket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("buildSocketUrl preserves /$default path and appends threadId and userId", () => {
    const url = buildSocketUrl(
      "wss://abc.execute-api.us-east-2.amazonaws.com/$default",
      "thread-123",
      "user-456",
    );

    expect(url).toBe(
      "wss://abc.execute-api.us-east-2.amazonaws.com/$default?threadId=thread-123&userId=user-456",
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
    const gateway = createThreadSocketGateway({ baseUrl: undefined });
    const onStatusChange = vi.fn();

    const sub = gateway.connect(
      { threadId: "t-1", userId: "u-1" },
      { onStatusChange, onEvent: vi.fn(), onReconnected: vi.fn() },
    );
    sub.reconnect();
    sub.close();

    expect(onStatusChange).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenCalledWith("disabled");
  });

  it("delivers matching thread events and ignores mismatched threadId or malformed frames", () => {
    const sockets: FakeWebSocket[] = [];
    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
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
      { threadId: "t-1", userId: "u-1" },
      {
        onStatusChange: (s) => statuses.push(s),
        onEvent,
        onReconnected,
      },
    );

    expect(statuses).toEqual(["connecting"]);
    expect(sockets[0]?.url).toBe(
      "wss://example.com/$default?threadId=t-1&userId=u-1",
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

  it("sends periodic $default ping heartbeats while connected and stops on close", () => {
    const sockets: FakeWebSocket[] = [];
    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
      heartbeatIntervalMs: 30_000,
      createWebSocket: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const sub = gateway.connect(
      { threadId: "t-1", userId: "u-1" },
      { onStatusChange: vi.fn(), onEvent: vi.fn(), onReconnected: vi.fn() },
    );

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

  it("retries unexpected drops with exponential backoff, fires onReconnected on recovery, and stops after maxAttempts", () => {
    const sockets: FakeWebSocket[] = [];
    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
      reconnectBaseDelayMs: 1000,
      reconnectMaxDelayMs: 4000,
      maxReconnectAttempts: 2,
      createWebSocket: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const statuses: SocketConnectionStatus[] = [];
    const onReconnected = vi.fn();

    const sub = gateway.connect(
      { threadId: "t-1", userId: "u-1" },
      {
        onStatusChange: (s) => statuses.push(s),
        onEvent: vi.fn(),
        onReconnected,
      },
    );

    sockets[0]?.simulateOpen();
    // Unexpected drop -> schedules attempt 1 after 1000ms
    sockets[0]?.simulateClose();
    expect(statuses.at(-1)).toBe("reconnecting");

    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);

    // Attempt 1 recovers -> connected + onReconnected fired
    sockets[1]?.simulateOpen();
    expect(statuses.at(-1)).toBe("connected");
    expect(onReconnected).toHaveBeenCalledTimes(1);

    // Drop again and fail both attempts -> settles into "disconnected"
    sockets[1]?.simulateClose();
    vi.advanceTimersByTime(1000);
    sockets[2]?.simulateClose();
    vi.advanceTimersByTime(2000);
    sockets[3]?.simulateClose();

    expect(statuses.at(-1)).toBe("disconnected");
    expect(sockets).toHaveLength(4);

    // Manual reconnect resets attempts and triggers onReconnected on open
    sub.reconnect();
    expect(sockets).toHaveLength(5);
    sockets[4]?.simulateOpen();
    expect(statuses.at(-1)).toBe("connected");
    expect(onReconnected).toHaveBeenCalledTimes(2);

    sub.close();
  });

  it("never reconnects after intentional client close", () => {
    const sockets: FakeWebSocket[] = [];
    const gateway = createThreadSocketGateway({
      baseUrl: "wss://example.com/$default",
      reconnectBaseDelayMs: 500,
      createWebSocket: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const sub = gateway.connect(
      { threadId: "t-1", userId: "u-1" },
      { onStatusChange: vi.fn(), onEvent: vi.fn(), onReconnected: vi.fn() },
    );

    sockets[0]?.simulateOpen();
    sub.close();
    vi.advanceTimersByTime(10_000);

    expect(sockets).toHaveLength(1);
  });
});
