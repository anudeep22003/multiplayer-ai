/**
 * View-Model / Orchestration hook for the Thread Room.
 *
 * Abstraction purpose:
 * - Coordinates TanStack Query reads for `roomQueryKeys.messages(threadId)`,
 *   REST message creation & AI triggering via `RoomGateway`, and live server
 *   push via `useThreadSocket`.
 * - Emits domain events onto the central `EventBus` so BOTH Room's messages
 *   cache and Lobby's sidebar thread order stay in sync without sibling imports.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useAppEventBus } from "@/app/AppRuntimeContext";
import type { ThreadId, UserId } from "@/domain/thread";
import { roomApi, roomQueryKeys } from "./api";
import { reconcileFetchedMessages } from "./cache";
import type {
  Message,
  RoomController,
  RoomEvent,
  RoomGateway,
  SocketConnectionStatus,
  ThreadSocketGateway,
} from "./contracts";
import {
  selectHasUnansweredUserMessage,
  selectIsAIGenerating,
  selectMessageViewModels,
  selectRoomFeedState,
  selectSendMessageState,
  selectTriggerAIState,
} from "./model";
import { useThreadSocket } from "./useThreadSocket";

export interface UseRoomControllerOptions {
  readonly gateway?: RoomGateway;
  readonly socketGateway?: ThreadSocketGateway;
  readonly eventBus?: { emit(event: RoomEvent): void };
}

export function useRoomController(
  threadId: ThreadId,
  currentUserId: UserId,
  options: UseRoomControllerOptions = {},
): RoomController {
  const defaultEventBus = useAppEventBus();
  const queryClient = useQueryClient();
  const gateway = options.gateway ?? roomApi;
  const eventBus = options.eventBus ?? defaultEventBus;

  const socketStatusRef = useRef<SocketConnectionStatus>("disconnected");

  const messagesQuery = useQuery({
    queryKey: roomQueryKeys.messages(threadId),
    queryFn: async ({ signal }) => {
      const fetched = await gateway.listMessages(threadId, signal);
      const cached = queryClient.getQueryData<ReadonlyArray<Message>>(
        roomQueryKeys.messages(threadId),
      );
      return reconcileFetchedMessages(cached, fetched);
    },
    // Only refetch on window focus when the WebSocket is not live;
    // `socket.reconnected` already invalidates and resyncs after real drops.
    refetchOnWindowFocus: () => socketStatusRef.current !== "connected",
  });

  const sendMutation = useMutation({
    mutationFn: (content: string) => gateway.createMessage(threadId, content),
    onSuccess: (message) => {
      // Single domain fact updates both Room's message list and Lobby's sidebar sort order.
      eventBus.emit({
        type: "message.confirmed",
        threadId,
        message,
        source: "rest",
      });
    },
  });

  const triggerAIMutation = useMutation({
    mutationFn: () => gateway.triggerAI(threadId),
    onSuccess: (message) => {
      eventBus.emit({
        type: "ai.stream.started",
        threadId,
        message,
        source: "rest",
      });
    },
  });

  const rawMessages = messagesQuery.data ?? [];
  const feedState = selectRoomFeedState(messagesQuery);
  const sendState = selectSendMessageState(sendMutation);
  const triggerAIState = selectTriggerAIState(triggerAIMutation);
  const messages = selectMessageViewModels(rawMessages, currentUserId);
  const isAIGenerating = selectIsAIGenerating(rawMessages, triggerAIState);
  const hasUnansweredUserMessage = selectHasUnansweredUserMessage(rawMessages);
  const isEmpty = feedState.status === "ready" && messages.length === 0;
  const canSendMessage =
    feedState.status === "ready" && sendState.status !== "sending";
  const canTriggerAI =
    feedState.status === "ready" && hasUnansweredUserMessage && !isAIGenerating;

  // Gate WebSocket $connect on `feedState.status === "ready"` so 403/400 routes
  // never trigger unnecessary WsHandler Lambda invocations.
  const { connectionStatus, reconnect } = useThreadSocket({
    threadId,
    userId: currentUserId,
    enabled: feedState.status === "ready",
    gateway: options.socketGateway,
    eventBus,
    // Sync live socket status into `socketStatusRef` synchronously so
    // `messagesQuery.refetchOnWindowFocus` (declared above) reads current state.
    onStatusChange(status) {
      socketStatusRef.current = status;
    },
    // Clear any stale Ask AI mutation error (e.g. a 409 conflict race) once a
    // remote stream starts or finishes; otherwise TanStack's mutation error
    // stays stuck red even after the AI finishes responding.
    onAIStreamEvent() {
      if (triggerAIMutation.isError) {
        triggerAIMutation.reset();
      }
    },
  });

  async function sendMessage(content: string): Promise<boolean> {
    const trimmed = content.trim();
    if (!trimmed || !canSendMessage) {
      return false;
    }

    try {
      await sendMutation.mutateAsync(trimmed);
      return true;
    } catch {
      // Error state is recorded on `sendMutation`; returning `false` preserves the user's draft.
      return false;
    }
  }

  async function triggerAI(): Promise<void> {
    if (!canTriggerAI) {
      return;
    }

    try {
      await triggerAIMutation.mutateAsync();
    } catch {
      // Error state is recorded on `triggerAIMutation` for AskAIBar to surface.
    }
  }

  function clearSendError() {
    if (sendMutation.isError) {
      sendMutation.reset();
    }
  }

  function clearTriggerAIError() {
    if (triggerAIMutation.isError) {
      triggerAIMutation.reset();
    }
  }

  function retryLoadMessages() {
    void messagesQuery.refetch();
  }

  return {
    threadId,
    messages,
    feedState,
    sendState,
    triggerAIState,
    connectionStatus,
    canSendMessage,
    canTriggerAI,
    isAIGenerating,
    canReconnect: connectionStatus === "disconnected",
    isEmpty,
    sendMessage,
    triggerAI,
    clearSendError,
    clearTriggerAIError,
    retryLoadMessages,
    reconnectSocket: reconnect,
  };
}
