import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import {
  applyStreamChunk,
  markStreamFailed,
  mergeMessageInList,
  parseMessage,
  parseMessageList,
  parseWSTicketResponse,
  reconcileFetchedMessages,
  upsertStreamingMessage,
} from "./api";
import type { Message } from "./contracts";

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "msg-1",
    threadId: "thread-1",
    role: "user",
    senderId: "user-1",
    senderUsername: "alice",
    model: null,
    status: "complete",
    seq: 0,
    content: "Hello world",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

function makeAssistantMessage(overrides: Partial<Message> = {}): Message {
  return makeMessage({
    id: "ai-1",
    role: "assistant",
    senderId: null,
    senderUsername: null,
    model: "mock-v1",
    status: "streaming",
    seq: 0,
    content: "",
    createdAt: "2026-12-01T10:01:00Z",
    ...overrides,
  });
}

describe("room api", () => {
  it("parseMessage accepts user and assistant payloads", () => {
    const userMsg = makeMessage();
    const aiMsg = makeAssistantMessage({
      status: "complete",
      seq: 3,
      content: "Done",
    });

    expect(parseMessage(userMsg)).toEqual(userMsg);
    expect(parseMessage(aiMsg)).toEqual(aiMsg);
  });

  it("parseMessage throws ApiError(invalid_response) for invalid payloads", () => {
    expect(() => parseMessage({ id: "msg-1" })).toThrowError(ApiError);
  });

  it("parseMessageList accepts empty and populated { messages } payloads", () => {
    expect(parseMessageList({ messages: [] })).toEqual([]);

    const messages = [
      makeMessage({ id: "m-1" }),
      makeAssistantMessage({
        id: "m-2",
        content: "Second",
        status: "complete",
      }),
    ];
    expect(parseMessageList({ messages })).toEqual(messages);
  });

  it("parseMessageList throws ApiError(invalid_response) when messages key is missing", () => {
    expect(() => parseMessageList({})).toThrowError(ApiError);
  });

  it("mergeMessageInList inserts into undefined/empty cache and sorts chronologically", () => {
    const second = makeMessage({
      id: "m-2",
      createdAt: "2026-12-01T10:02:00Z",
    });
    const first = makeMessage({
      id: "m-1",
      createdAt: "2026-12-01T10:01:00Z",
    });

    expect(mergeMessageInList(undefined, second)).toEqual([second]);
    expect(mergeMessageInList([second], first).map((m) => m.id)).toEqual([
      "m-1",
      "m-2",
    ]);
  });

  it("mergeMessageInList deduplicates by id and tie-breaks equal timestamps by id ASC", () => {
    const mA = makeMessage({ id: "m-a", createdAt: "2026-12-01T10:00:00Z" });
    const mB = makeMessage({ id: "m-b", createdAt: "2026-12-01T10:00:00Z" });

    const withBoth = mergeMessageInList([mB], mA);
    expect(withBoth.map((m) => m.id)).toEqual(["m-a", "m-b"]);

    const deduplicated = mergeMessageInList(withBoth, {
      ...mA,
      content: "Updated echo",
    });
    expect(deduplicated).toHaveLength(2);
    expect(deduplicated[0].content).toBe("Updated echo");
  });

  it("upsertStreamingMessage preserves streamed chunks and never regresses terminal status", () => {
    const initial = makeAssistantMessage({ seq: 0, content: "" });
    const withStart = upsertStreamingMessage(undefined, initial);
    expect(withStart).toEqual([initial]);

    const afterChunk = applyStreamChunk(withStart, {
      threadId: "thread-1",
      messageId: "ai-1",
      delta: "Hello ",
      seq: 1,
    });
    // Late duplicate start from REST/WS must not wipe content or seq.
    const afterLateStart = upsertStreamingMessage(afterChunk, initial);
    expect(afterLateStart[0].content).toBe("Hello ");
    expect(afterLateStart[0].seq).toBe(1);

    // Completed message must not regress back to streaming.
    const completed = mergeMessageInList(afterLateStart, {
      ...initial,
      status: "complete",
      seq: 2,
      content: "Hello world",
    });
    const afterStaleStart = upsertStreamingMessage(completed, initial);
    expect(afterStaleStart[0].status).toBe("complete");
    expect(afterStaleStart[0].content).toBe("Hello world");
  });

  it("applyStreamChunk enforces monotonic seq and creates placeholder if chunk arrives early", () => {
    const early = applyStreamChunk(undefined, {
      threadId: "thread-1",
      messageId: "ai-early",
      delta: "First",
      seq: 1,
    });
    expect(early).toHaveLength(1);
    expect(early[0]).toMatchObject({
      id: "ai-early",
      role: "assistant",
      status: "streaming",
      seq: 1,
      content: "First",
    });

    // Duplicate/older seq is ignored.
    const dup = applyStreamChunk(early, {
      threadId: "thread-1",
      messageId: "ai-early",
      delta: "First",
      seq: 1,
    });
    expect(dup[0].content).toBe("First");

    const next = applyStreamChunk(dup, {
      threadId: "thread-1",
      messageId: "ai-early",
      delta: " second",
      seq: 2,
    });
    expect(next[0].content).toBe("First second");
    expect(next[0].seq).toBe(2);

    // Gapped chunk (e.g. after a missed chunk or mid-stream refresh) is ignored.
    const gapped = applyStreamChunk(next, {
      threadId: "thread-1",
      messageId: "ai-early",
      delta: " fourth",
      seq: 4,
    });
    expect(gapped[0].content).toBe("First second");
    expect(gapped[0].seq).toBe(2);

    // Early non-1 chunk creates a blank "Thinking…" placeholder instead of partial mid-sentence text.
    const earlyGapped = applyStreamChunk(undefined, {
      threadId: "thread-1",
      messageId: "ai-mid-join",
      delta: "mid-sentence fragment",
      seq: 5,
    });
    expect(earlyGapped[0]).toMatchObject({
      id: "ai-mid-join",
      status: "streaming",
      seq: 0,
      content: "",
    });

    // A mid-stream refresher at seq: 0 ignores seq: 5 and heals cleanly on ai_stream_completed.
    const afterRefreshGap = applyStreamChunk(earlyGapped, {
      threadId: "thread-1",
      messageId: "ai-mid-join",
      delta: "another fragment",
      seq: 5,
    });
    expect(afterRefreshGap[0].content).toBe("");
    expect(afterRefreshGap[0].seq).toBe(0);

    const healed = mergeMessageInList(afterRefreshGap, {
      ...afterRefreshGap[0],
      status: "complete",
      seq: 6,
      content: "Complete authoritative answer.",
    });
    expect(healed[0].content).toBe("Complete authoritative answer.");
    expect(healed[0].status).toBe("complete");
  });

  it("markStreamFailed flips streaming row to failed without regressing complete rows", () => {
    const streaming = [
      makeAssistantMessage({ id: "ai-1", status: "streaming" }),
    ];
    expect(markStreamFailed(streaming, "ai-1")[0].status).toBe("failed");

    const complete = [
      makeAssistantMessage({ id: "ai-2", status: "complete", content: "Done" }),
    ];
    expect(markStreamFailed(complete, "ai-2")[0].status).toBe("complete");
  });

  it("reconcileFetchedMessages preserves ahead streaming rows and accepts ahead checkpoints or terminal rows", () => {
    const userMsg = makeMessage({ id: "m-1" });
    const cachedStreaming = makeAssistantMessage({
      id: "ai-1",
      status: "streaming",
      seq: 3,
      content: "Hello world",
    });

    // Older Postgres streaming snapshot (seq: 0) must not wipe streamed chunks.
    const fetchedStale = [
      userMsg,
      makeAssistantMessage({
        id: "ai-1",
        status: "streaming",
        seq: 0,
        content: "",
      }),
    ];
    expect(
      reconcileFetchedMessages([userMsg, cachedStreaming], fetchedStale),
    ).toEqual([userMsg, cachedStreaming]);

    // Step 5 server checkpoint ahead of cache (seq: 5 > 3) replaces cached row.
    const fetchedAhead = [
      userMsg,
      makeAssistantMessage({
        id: "ai-1",
        status: "streaming",
        seq: 5,
        content: "Hello world from DB",
      }),
    ];
    expect(
      reconcileFetchedMessages([userMsg, cachedStreaming], fetchedAhead),
    ).toEqual(fetchedAhead);

    // Terminal server rows ("complete" | "failed") always win.
    const fetchedComplete = [
      userMsg,
      makeAssistantMessage({
        id: "ai-1",
        status: "complete",
        seq: 5,
        content: "Final text",
      }),
    ];
    expect(
      reconcileFetchedMessages([userMsg, cachedStreaming], fetchedComplete),
    ).toEqual(fetchedComplete);

    const fetchedFailed = [
      userMsg,
      makeAssistantMessage({
        id: "ai-1",
        status: "failed",
        seq: 0,
        content: "",
      }),
    ];
    expect(
      reconcileFetchedMessages([userMsg, cachedStreaming], fetchedFailed),
    ).toEqual(fetchedFailed);

    // Older pre-insert snapshot missing `ai-1` still keeps cached streaming row sorted in place.
    expect(
      reconcileFetchedMessages([userMsg, cachedStreaming], [userMsg]),
    ).toEqual([userMsg, cachedStreaming]);
  });

  it("parseWSTicketResponse accepts valid ticket payloads and rejects missing fields", () => {
    expect(
      parseWSTicketResponse({
        ticket: "v1.payload.sig",
        expiresAt: "2026-12-07T18:05:30Z",
      }),
    ).toBe("v1.payload.sig");

    expect(() =>
      parseWSTicketResponse({
        ticket: "",
        expiresAt: "2026-12-07T18:05:30Z",
      }),
    ).toThrowError(ApiError);

    expect(() =>
      parseWSTicketResponse({
        ticket: "v1.payload.sig",
      }),
    ).toThrowError(ApiError);
  });
});
