import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import { mergeMessageInList, parseMessage, parseMessageList } from "./api";
import type { Message } from "./contracts";

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "msg-1",
    threadId: "thread-1",
    senderId: "user-1",
    senderUsername: "alice",
    content: "Hello world",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("room api", () => {
  it("parseMessage accepts a valid backend message payload", () => {
    const raw = makeMessage();

    expect(parseMessage(raw)).toEqual(raw);
  });

  it("parseMessage throws ApiError(invalid_response) for invalid payloads", () => {
    expect(() => parseMessage({ id: "msg-1" })).toThrowError(ApiError);
  });

  it("parseMessageList accepts empty and populated { messages } payloads", () => {
    expect(parseMessageList({ messages: [] })).toEqual([]);

    const messages = [
      makeMessage({ id: "m-1" }),
      makeMessage({ id: "m-2", content: "Second" }),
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
});
