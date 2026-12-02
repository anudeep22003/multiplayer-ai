/**
 * View-Model / Orchestration hook for the Thread Room (Slice 3 — zero `useEffect`s).
 *
 * Abstraction purpose:
 * - Coordinates TanStack Query reads for `roomQueryKeys.messages(threadId)` and
 *   REST message creation via `RoomGateway`.
 * - Emits `message.confirmed` onto the central `EventBus` so BOTH Room's messages
 *   cache and Lobby's sidebar thread order stay in sync without sibling imports.
 */

import { useMutation, useQuery } from "@tanstack/react-query";
import { useAppEventBus } from "@/app/AppRuntimeContext";
import type { ThreadId, UserId } from "@/domain/thread";
import { roomApi, roomQueryKeys } from "./api";
import type { RoomController, RoomEvent, RoomGateway } from "./contracts";
import {
  selectMessageViewModels,
  selectRoomFeedState,
  selectSendMessageState,
} from "./model";

export interface UseRoomControllerOptions {
  readonly gateway?: RoomGateway;
  readonly eventBus?: { emit(event: RoomEvent): void };
}

export function useRoomController(
  threadId: ThreadId,
  currentUserId: UserId,
  options: UseRoomControllerOptions = {},
): RoomController {
  const defaultEventBus = useAppEventBus();
  const gateway = options.gateway ?? roomApi;
  const eventBus = options.eventBus ?? defaultEventBus;

  const messagesQuery = useQuery({
    queryKey: roomQueryKeys.messages(threadId),
    queryFn: ({ signal }) => gateway.listMessages(threadId, signal),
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

  const feedState = selectRoomFeedState(messagesQuery);
  const sendState = selectSendMessageState(sendMutation);
  const messages = selectMessageViewModels(
    messagesQuery.data ?? [],
    currentUserId,
  );
  const canSendMessage =
    feedState.status === "ready" && sendState.status !== "sending";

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

  function clearSendError() {
    if (sendMutation.isError) {
      sendMutation.reset();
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
    // Wired to useThreadSocket in Commit 2.
    connectionStatus: "disabled",
    canSendMessage,
    canReconnect: false,
    isEmpty: feedState.status === "ready" && messages.length === 0,
    sendMessage,
    clearSendError,
    retryLoadMessages,
    reconnectSocket: () => {},
  };
}
