import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import { parseThread, parseThreadList, upsertThreadInList } from "./lobby.api";
import type { Thread } from "./lobby.contracts";

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "thread-1",
    title: "Sprint Planning",
    inviteToken: "tok-abc",
    createdBy: "user-1",
    createdAt: "2026-11-28T10:00:00Z",
    updatedAt: "2026-11-28T10:00:00Z",
    ...overrides,
  };
}

describe("lobby.api", () => {
  it("parseThread accepts a valid backend thread payload", () => {
    const raw = makeThread();

    expect(parseThread(raw)).toEqual(raw);
  });

  it("parseThread throws ApiError(invalid_response) for invalid payloads", () => {
    expect(() => parseThread({ id: "thread-1" })).toThrowError(ApiError);

    try {
      parseThread({ id: "thread-1" });
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe("invalid_response");
    }
  });

  it("parseThreadList accepts empty and populated { threads } payloads", () => {
    expect(parseThreadList({ threads: [] })).toEqual([]);

    const threads = [makeThread({ id: "t-1" }), makeThread({ id: "t-2" })];
    expect(parseThreadList({ threads })).toEqual(threads);
  });

  it("parseThreadList throws ApiError(invalid_response) when threads is missing", () => {
    expect(() => parseThreadList({})).toThrowError(ApiError);
    expect(() => parseThreadList({ threads: [{ id: "" }] })).toThrowError(
      ApiError,
    );
  });

  it("upsertThreadInList inserts into an undefined or empty cache", () => {
    const created = makeThread({ id: "t-new" });

    expect(upsertThreadInList(undefined, created)).toEqual([created]);
    expect(upsertThreadInList([], created)).toEqual([created]);
  });

  it("upsertThreadInList deduplicates by id and sorts updatedAt DESC", () => {
    const older = makeThread({
      id: "t-1",
      title: "Older",
      updatedAt: "2026-11-28T09:00:00Z",
    });
    const middle = makeThread({
      id: "t-2",
      title: "Middle",
      updatedAt: "2026-11-28T10:00:00Z",
    });
    const updatedOlder = makeThread({
      id: "t-1",
      title: "Older (bumped)",
      updatedAt: "2026-11-28T11:00:00Z",
    });

    const result = upsertThreadInList([middle, older], updatedOlder);

    expect(result).toHaveLength(2);
    expect(result.map((t) => t.id)).toEqual(["t-1", "t-2"]);
    expect(result[0].title).toBe("Older (bumped)");
  });
});
