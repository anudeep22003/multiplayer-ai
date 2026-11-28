import { describe, it } from "vitest";

describe("LobbySidebar (browser)", () => {
  it.todo("renders loading state then lists threads returned by LobbyGateway");
  it.todo("renders empty state when LobbyGateway returns no threads");
  it.todo("renders error state and reloads threads when clicking Retry");
  it.todo(
    "creates a thread, prepends it in the sidebar, clears input, and navigates to /t/:id",
  );
  it.todo(
    "preserves draft title and shows role=alert on create failure, clearing alert on edit",
  );
  it.todo(
    "navigates to /t/:id and highlights the active row when clicking a thread",
  );
  it.todo("navigates to /j when clicking Join thread");
});
