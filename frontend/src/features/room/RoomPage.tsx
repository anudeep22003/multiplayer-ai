/**
 * Route entry for `/t/:threadId`.
 *
 * Mounts `<RoomView key={threadId} />` so navigating between threads resets the
 * composer draft, mutation errors, and per-thread WebSocket lifecycle cleanly
 * without manual reset `useEffect`s.
 */

import { useOutletContext, useParams } from "react-router";
import type { WorkspaceOutletContext } from "@/app/AppShell";
import type { ThreadId, UserId } from "@/domain/thread";
import { AskAIBar } from "./components/AskAIBar";
import { ConnectionStatus } from "./components/ConnectionStatus";
import { MessageComposer } from "./components/MessageComposer";
import { MessageList } from "./components/MessageList";
import type { RoomGateway, ThreadSocketGateway } from "./contracts";
import { useRoomController } from "./useRoomController";

export interface RoomPageProps {
  readonly currentUserId: UserId;
  readonly roomGateway?: RoomGateway;
  readonly socketGateway?: ThreadSocketGateway;
}

interface RoomViewProps {
  readonly threadId: ThreadId;
  readonly currentUserId: UserId;
  readonly roomGateway?: RoomGateway;
  readonly socketGateway?: ThreadSocketGateway;
  readonly onOpenJoin: () => void;
}

function RoomView({
  threadId,
  currentUserId,
  roomGateway,
  socketGateway,
  onOpenJoin,
}: RoomViewProps) {
  const room = useRoomController(threadId, currentUserId, {
    gateway: roomGateway,
    socketGateway,
  });

  return (
    <section
      aria-label="Thread conversation"
      className="flex min-h-0 flex-1 flex-col"
    >
      {room.feedState.status === "ready" && (
        <ConnectionStatus
          status={room.connectionStatus}
          canReconnect={room.canReconnect}
          onReconnect={room.reconnectSocket}
        />
      )}

      <MessageList
        messages={room.messages}
        feedState={room.feedState}
        isEmpty={room.isEmpty}
        onRetry={room.retryLoadMessages}
        onOpenJoin={onOpenJoin}
      />

      {room.feedState.status === "ready" && (
        <AskAIBar
          triggerAIState={room.triggerAIState}
          canTriggerAI={room.canTriggerAI}
          isAIGenerating={room.isAIGenerating}
          isEmpty={room.isEmpty}
          onTriggerAI={room.triggerAI}
        />
      )}

      <MessageComposer
        sendState={room.sendState}
        canSend={room.canSendMessage}
        onSend={room.sendMessage}
        onEdit={room.clearSendError}
      />
    </section>
  );
}

export function RoomPage({
  currentUserId,
  roomGateway,
  socketGateway,
}: RoomPageProps) {
  const { threadId } = useParams();
  // Read `openJoinModal` from AppShell's Outlet context for the 403 forbidden prompt.
  const { openJoinModal } = useOutletContext<WorkspaceOutletContext>();

  if (!threadId) {
    return null;
  }

  return (
    <RoomView
      key={threadId}
      threadId={threadId}
      currentUserId={currentUserId}
      roomGateway={roomGateway}
      socketGateway={socketGateway}
      onOpenJoin={openJoinModal}
    />
  );
}
