import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import { parseMessage, parseMessageList, parseWSTicketResponse } from "./api";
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
