import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import type { Thread } from "./lobby.contracts";
import { type AsyncRequestSnapshot, deriveLobbyViewState } from "./lobby.model";

const IDLE_REQUEST: AsyncRequestSnapshot = {
  isPending: false,
  isError: false,
  error: null,
};

function makeThread(id: string, title: string): Thread {
  return {
    id,
    title,
    inviteToken: `tok-${id}`,
    createdBy: "user-1",
    createdAt: "2026-11-28T10:00:00Z",
    updatedAt: "2026-11-28T10:00:00Z",
  };
}

describe("deriveLobbyViewState", () => {
  it("marks only the thread matching activeThreadId as active", () => {
    const view = deriveLobbyViewState({
      threads: [makeThread("t-1", "First"), makeThread("t-2", "Second")],
      activeThreadId: "t-2",
      listRequest: IDLE_REQUEST,
      createRequest: IDLE_REQUEST,
    });

    expect(view.loadState).toEqual({ status: "ready" });
    expect(view.isEmpty).toBe(false);
    expect(
      view.threads.map((t) => ({ id: t.id, isActive: t.isActive })),
    ).toEqual([
      { id: "t-1", isActive: false },
      { id: "t-2", isActive: true },
    ]);
  });

  it("returns loading loadState and isEmpty=false while threads are pending", () => {
    const view = deriveLobbyViewState({
      threads: [],
      activeThreadId: null,
      listRequest: { isPending: true, isError: false, error: null },
      createRequest: IDLE_REQUEST,
    });

    expect(view.loadState).toEqual({ status: "loading" });
    expect(view.isEmpty).toBe(false);
    expect(view.canCreateThread).toBe(true);
  });

  it("returns error loadState with tailored copy when listing fails", () => {
    const networkView = deriveLobbyViewState({
      threads: [],
      activeThreadId: null,
      listRequest: {
        isPending: false,
        isError: true,
        error: new ApiError("network", "offline"),
      },
      createRequest: IDLE_REQUEST,
    });

    expect(networkView.loadState).toEqual({
      status: "error",
      message:
        "Could not reach the server. Check your connection and try again.",
    });
    expect(networkView.isEmpty).toBe(false);

    const serverView = deriveLobbyViewState({
      threads: [],
      activeThreadId: null,
      listRequest: {
        isPending: false,
        isError: true,
        error: new ApiError("server", "500", 500),
      },
      createRequest: IDLE_REQUEST,
    });

    expect(serverView.loadState).toEqual({
      status: "error",
      message: "Could not load your threads. Try again.",
    });
  });

  it("returns ready loadState and isEmpty=true when loaded with zero threads", () => {
    const view = deriveLobbyViewState({
      threads: [],
      activeThreadId: null,
      listRequest: IDLE_REQUEST,
      createRequest: IDLE_REQUEST,
    });

    expect(view.loadState).toEqual({ status: "ready" });
    expect(view.isEmpty).toBe(true);
  });

  it("disables canCreateThread while a create request is pending", () => {
    const view = deriveLobbyViewState({
      threads: [],
      activeThreadId: null,
      listRequest: IDLE_REQUEST,
      createRequest: { isPending: true, isError: false, error: null },
    });

    expect(view.createState).toEqual({ status: "creating" });
    expect(view.canCreateThread).toBe(false);
  });

  it("returns failed createState with tailored copy when thread creation fails", () => {
    const view = deriveLobbyViewState({
      threads: [],
      activeThreadId: null,
      listRequest: IDLE_REQUEST,
      createRequest: {
        isPending: false,
        isError: true,
        error: new ApiError("unauthorized", "401", 401),
      },
    });

    expect(view.createState).toEqual({
      status: "failed",
      message: "Your session expired. Log in again to continue.",
    });
    expect(view.canCreateThread).toBe(true);
  });
});
