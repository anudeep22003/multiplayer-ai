import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import { parseThread, type Thread } from "./thread";

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "thread-1",
    title: "Sprint Planning",
    inviteToken: "tok-abc12345",
    createdBy: "user-1",
    aiStatus: "idle",
    createdAt: "2026-11-28T10:00:00Z",
    updatedAt: "2026-11-28T10:00:00Z",
    ...overrides,
  };
}

describe("domain thread boundary", () => {
  it("parseThread accepts a valid backend thread payload", () => {
    const raw = makeThread();

    expect(parseThread(raw)).toEqual(raw);
  });

  it("parseThread throws ApiError(invalid_response) for malformed payloads", () => {
    expect(() => parseThread({ id: "thread-1" })).toThrowError(ApiError);

    try {
      parseThread({ id: "thread-1" });
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe("invalid_response");
    }
  });
});
