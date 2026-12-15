/**
 * Playwright Chromium integration tests for Thread Room Ask AI triggering,
 * live streaming chunks, 409 conflicts, failures, and reconnect reconciliation.
 */

import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import type { Message, RoomGateway } from "../contracts";
import {
  createFakeSocketGateway,
  makeMessage,
  makeThread,
  renderRoomApp,
} from "./roomTestHarness";

describe("Thread Room Ask AI & streaming (browser)", () => {
  it("disables Ask AI on an empty thread and enables it once a message exists", async () => {
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi.fn().mockResolvedValue([]),
        createMessage: vi.fn().mockResolvedValue(makeMessage({ id: "m-1" })),
      },
      socketGateway: fakeSocket.gateway,
    });

    const askButton = screen.getByRole("button", { name: "Ask AI" });
    await expect.element(askButton).toBeDisabled();

    await screen.getByLabelText("Message").fill("Hello AI");
    await screen.getByRole("button", { name: "Send" }).click();

    await expect.element(askButton).toBeEnabled();
  });

  it("triggers Ask AI, keeps Send usable mid-stream, streams chunks live, and reconciles on completion", async () => {
    const olderThread = makeThread({
      id: "t-1",
      title: "AI Active Thread",
      updatedAt: "2026-12-01T08:00:00Z",
    });
    const newerThread = makeThread({
      id: "t-2",
      title: "Newer Thread",
      updatedAt: "2026-12-01T10:00:00Z",
    });

    const pendingAI = makeMessage({
      id: "ai-1",
      threadId: "t-1",
      role: "assistant",
      senderId: null,
      senderUsername: null,
      model: "mock-v1",
      status: "streaming",
      seq: 0,
      content: "",
      createdAt: "2026-12-01T11:00:00Z",
    });

    const triggerAI = vi
      .fn<RoomGateway["triggerAI"]>()
      .mockResolvedValue(pendingAI);
    const createMessage = vi
      .fn<RoomGateway["createMessage"]>()
      .mockResolvedValue(
        makeMessage({
          id: "m-mid",
          content: "Chatting while AI streams",
          createdAt: "2026-12-01T11:00:01Z",
        }),
      );
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      initialRoute: "/t/t-1",
      lobbyGateway: {
        listThreads: vi.fn().mockResolvedValue([newerThread, olderThread]),
        createThread: vi.fn(),
        renameThread: vi.fn(),
      },
      roomGateway: {
        listMessages: vi
          .fn()
          .mockResolvedValue([makeMessage({ id: "m-1", content: "Prompt?" })]),
        createMessage,
        triggerAI,
      },
      socketGateway: fakeSocket.gateway,
    });

    await screen.getByRole("button", { name: "Ask AI" }).click();
    expect(triggerAI).toHaveBeenCalledWith("t-1");

    // Disabled Ask AI placeholder ("Thinking…") while Send remains enabled for human chat.
    await expect.element(screen.getByText("Thinking…")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "AI is responding…" }))
      .toBeDisabled();

    await screen.getByLabelText("Message").fill("Chatting while AI streams");
    await screen.getByRole("button", { name: "Send" }).click();
    await expect
      .element(screen.getByText("Chatting while AI streams"))
      .toBeVisible();

    // Streamed WebSocket chunks render incrementally.
    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-1",
      delta: "Live answer ",
      seq: 1,
    });
    await expect.element(screen.getByText("Live answer")).toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-1",
      delta: "complete.",
      seq: 2,
    });
    await expect
      .element(screen.getByText("Live answer complete."))
      .toBeVisible();

    // Completion finalizes the row, bumps Lobby sidebar order, and keeps Ask AI disabled
    // with a follow-up hint until another user message arrives.
    fakeSocket.emitEvent({
      type: "ai_stream_completed",
      threadId: "t-1",
      message: {
        ...pendingAI,
        status: "complete",
        seq: 2,
        content: "Live answer complete.",
        createdAt: "2026-12-01T12:00:00Z",
      },
    });

    await expect
      .element(screen.getByRole("button", { name: "Ask AI" }))
      .toBeDisabled();
    await expect
      .element(screen.getByText("Send a message to ask AI again."))
      .toBeVisible();

    const sidebarItems = screen
      .getByRole("navigation", { name: "Your threads" })
      .getByRole("listitem")
      .elements();
    expect(sidebarItems[0]?.textContent).toContain("AI Active Thread");

    // Sending or receiving a new human message hides the hint and re-enables Ask AI.
    fakeSocket.emitEvent({
      type: "user_message_created",
      threadId: "t-1",
      message: makeMessage({
        id: "m-follow-up",
        content: "Follow-up prompt",
        createdAt: "2026-12-01T12:01:00Z",
      }),
    });

    await expect
      .element(screen.getByText("Send a message to ask AI again."))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Ask AI" }))
      .toBeEnabled();
  });

  it("renders live AI stream on viewer tab, handles ai_stream_failed, and displays 409 conflicts", async () => {
    const fakeSocket = createFakeSocketGateway(true);
    const triggerAI = vi
      .fn<RoomGateway["triggerAI"]>()
      .mockRejectedValue(new ApiError("conflict", "busy", 409));

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi
          .fn()
          .mockResolvedValue([makeMessage({ id: "m-1", content: "Hi" })]),
        createMessage: vi.fn(),
        triggerAI,
      },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Live")).toBeVisible();

    // Viewer receives ai_stream_started -> chunk -> failed from another user's trigger.
    fakeSocket.emitEvent({
      type: "ai_stream_started",
      threadId: "t-1",
      messageId: "ai-viewer-1",
      model: "mock-v1",
      createdAt: "2026-12-01T10:05:00Z",
    });

    await expect
      .element(screen.getByRole("button", { name: "AI is responding…" }))
      .toBeDisabled();

    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-viewer-1",
      delta: "Partial output",
      seq: 1,
    });
    await expect.element(screen.getByText("Partial output")).toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_failed",
      threadId: "t-1",
      messageId: "ai-viewer-1",
      error: "AI response generation failed",
    });

    await expect
      .element(screen.getByText("AI response failed. Try Ask AI again."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Ask AI" }))
      .toBeEnabled();

    // Simulate 409 Conflict if another user grabbed the lock milliseconds earlier.
    await screen.getByRole("button", { name: "Ask AI" }).click();
    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .toBeVisible();
  });

  it("clears 409 Conflict error once ai_stream_started or ai_stream_completed arrives over WebSocket", async () => {
    const fakeSocket = createFakeSocketGateway(true);
    const triggerAI = vi
      .fn<RoomGateway["triggerAI"]>()
      .mockRejectedValue(new ApiError("conflict", "busy", 409));

    const screen = await renderRoomApp({
      roomGateway: {
        listMessages: vi
          .fn()
          .mockResolvedValue([makeMessage({ id: "m-1", content: "Hi" })]),
        createMessage: vi.fn(),
        triggerAI,
      },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Live")).toBeVisible();

    // 409 shows banner initially, then clears as soon as ai_stream_started arrives.
    await screen.getByRole("button", { name: "Ask AI" }).click();
    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_started",
      threadId: "t-1",
      messageId: "ai-race-1",
      model: "mock-v1",
      createdAt: "2026-12-01T10:05:00Z",
    });

    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .not.toBeInTheDocument();
    await expect.element(screen.getByText("Thinking…")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "AI is responding…" }))
      .toBeDisabled();

    // Complete stream, post a follow-up human message to re-enable Ask AI, trigger another
    // 409, and verify direct ai_stream_completed clears it too.
    fakeSocket.emitEvent({
      type: "ai_stream_completed",
      threadId: "t-1",
      message: makeMessage({
        id: "ai-race-1",
        role: "assistant",
        senderId: null,
        senderUsername: null,
        model: "mock-v1",
        status: "complete",
        seq: 1,
        content: "Done 1",
        createdAt: "2026-12-01T10:05:05Z",
      }),
    });

    fakeSocket.emitEvent({
      type: "user_message_created",
      threadId: "t-1",
      message: makeMessage({
        id: "m-2",
        content: "Follow up",
        createdAt: "2026-12-01T10:05:30Z",
      }),
    });

    await expect
      .element(screen.getByRole("button", { name: "Ask AI" }))
      .toBeEnabled();

    await screen.getByRole("button", { name: "Ask AI" }).click();
    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_completed",
      threadId: "t-1",
      message: makeMessage({
        id: "ai-race-2",
        role: "assistant",
        senderId: null,
        senderUsername: null,
        model: "mock-v1",
        status: "complete",
        seq: 1,
        content: "Done 2",
        createdAt: "2026-12-01T10:06:00Z",
      }),
    });

    await expect
      .element(screen.getByText("AI is already responding in this thread."))
      .not.toBeInTheDocument();
    await expect.element(screen.getByText("Done 2")).toBeVisible();
  });

  it("preserves live streamed chunks when an in-flight reconnect refetch resolves with stale seq: 0", async () => {
    let resolveRefetch!: (messages: ReadonlyArray<Message>) => void;
    const inFlightRefetch = new Promise<ReadonlyArray<Message>>((resolve) => {
      resolveRefetch = resolve;
    });

    const initialMsg = makeMessage({ id: "m-1", content: "Prompt?" });
    const listMessages = vi
      .fn<RoomGateway["listMessages"]>()
      .mockResolvedValueOnce([initialMsg])
      .mockImplementationOnce(() => inFlightRefetch);
    const fakeSocket = createFakeSocketGateway(true);

    const screen = await renderRoomApp({
      roomGateway: { listMessages, createMessage: vi.fn() },
      socketGateway: fakeSocket.gateway,
    });

    await expect.element(screen.getByText("Prompt?")).toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_started",
      threadId: "t-1",
      messageId: "ai-race",
      model: "mock-v1",
      createdAt: "2026-12-01T11:00:00Z",
    });
    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-race",
      delta: "Live ",
      seq: 1,
    });
    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-race",
      delta: "chunks",
      seq: 2,
    });
    await expect.element(screen.getByText("Live chunks")).toBeVisible();

    // Trigger reconnect invalidation -> holds listMessages in flight.
    fakeSocket.emitReconnected();
    await vi.waitFor(() => {
      expect(listMessages).toHaveBeenCalledTimes(2);
    });

    // While HTTP refetch is mid-air, chunk 3 arrives.
    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-race",
      delta: " streaming",
      seq: 3,
    });
    await expect
      .element(screen.getByText("Live chunks streaming"))
      .toBeVisible();

    // Now resolve the HTTP refetch with Postgres's older seq: 0 streaming row.
    resolveRefetch([
      initialMsg,
      makeMessage({
        id: "ai-race",
        role: "assistant",
        senderId: null,
        senderUsername: null,
        model: "mock-v1",
        status: "streaming",
        seq: 0,
        content: "",
        createdAt: "2026-12-01T11:00:00Z",
      }),
    ]);
    await Promise.resolve();

    // Live streamed chunks must survive, and seq 4 appends right onto seq 3.
    await expect
      .element(screen.getByText("Live chunks streaming"))
      .toBeVisible();

    fakeSocket.emitEvent({
      type: "ai_stream_chunk",
      threadId: "t-1",
      messageId: "ai-race",
      delta: " smoothly.",
      seq: 4,
    });
    await expect
      .element(screen.getByText("Live chunks streaming smoothly."))
      .toBeVisible();
  });
});
