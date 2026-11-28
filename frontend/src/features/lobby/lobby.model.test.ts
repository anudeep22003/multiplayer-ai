import { describe, it } from "vitest";

describe("lobby.model", () => {
  it.todo(
    "selectThreadSummaries marks only the thread matching activeThreadId as active",
  );
  it.todo(
    "selectLobbyLoadState maps pending -> loading, error -> error, otherwise ready",
  );
  it.todo(
    "selectCreateThreadState maps pending -> creating, error -> failed, otherwise idle",
  );
  it.todo(
    "selectLobbyCapabilities disables creation while creating and sets isEmpty only when ready with 0 threads",
  );
  it.todo(
    "formatLobbyError returns tailored copy for network vs server errors",
  );
});
