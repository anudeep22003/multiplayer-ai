import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import type { Thread } from "@/domain/thread";
import {
  bumpThreadActivity,
  parseThreadList,
  renameThreadInList,
  upsertThreadInList,
} from "./api";

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "thread-1",
    title: "Sprint Planning",
    inviteToken: "tok-abc",
    createdBy: "user-1",
    aiStatus: "idle",
    createdAt: "2026-11-28T10:00:00Z",
    updatedAt: "2026-11-28T10:00:00Z",
    ...overrides,
  };
}

describe("lobby api", () => {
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

  it("bumpThreadActivity moves the matching thread to the top without mutating others", () => {
    const newer = makeThread({
      id: "t-2",
      updatedAt: "2026-11-28T10:00:00Z",
    });
    const older = makeThread({
      id: "t-1",
      updatedAt: "2026-11-28T09:00:00Z",
    });

    const bumped = bumpThreadActivity(
      [newer, older],
      "t-1",
      "2026-11-28T12:00:00Z",
    );

    expect(bumped?.map((t) => t.id)).toEqual(["t-1", "t-2"]);
    expect(bumped?.[0].updatedAt).toBe("2026-11-28T12:00:00Z");
  });

  it("bumpThreadActivity returns cache unchanged when undefined or thread is missing", () => {
    const list = [makeThread({ id: "t-1" })];

    expect(
      bumpThreadActivity(undefined, "t-1", "2026-11-28T12:00:00Z"),
    ).toBeUndefined();
    expect(bumpThreadActivity(list, "t-unknown", "2026-11-28T12:00:00Z")).toBe(
      list,
    );
  });

  it("renameThreadInList updates title in place without changing order or updatedAt", () => {
    const newer = makeThread({
      id: "t-2",
      title: "Newer",
      updatedAt: "2026-11-28T10:00:00Z",
    });
    const older = makeThread({
      id: "t-1",
      title: "Older",
      updatedAt: "2026-11-28T09:00:00Z",
    });

    const renamed = renameThreadInList([newer, older], "t-1", "Renamed Older");

    expect(renamed?.map((t) => t.id)).toEqual(["t-2", "t-1"]);
    expect(renamed?.[1].title).toBe("Renamed Older");
    expect(renamed?.[1].updatedAt).toBe("2026-11-28T09:00:00Z");
  });

  it("renameThreadInList returns cache unchanged when undefined, missing, or title unchanged", () => {
    const list = [makeThread({ id: "t-1", title: "Same" })];

    expect(renameThreadInList(undefined, "t-1", "New")).toBeUndefined();
    expect(renameThreadInList(list, "t-unknown", "New")).toBe(list);
    expect(renameThreadInList(list, "t-1", "Same")).toBe(list);
  });
});
