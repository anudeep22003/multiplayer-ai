import { describe, it } from "vitest";

describe("lobby.api", () => {
  it.todo("parseThread accepts a valid backend thread payload");
  it.todo("parseThread throws ApiError(invalid_response) for invalid payloads");
  it.todo("parseThreadList accepts empty and populated { threads } payloads");
  it.todo(
    "parseThreadList throws ApiError(invalid_response) when threads is missing",
  );
  it.todo("upsertThreadInList inserts into an undefined or empty cache");
  it.todo("upsertThreadInList deduplicates by id and sorts updatedAt DESC");
});
