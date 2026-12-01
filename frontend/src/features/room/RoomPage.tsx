/**
 * Route entry for `/t/:threadId`.
 *
 * Mounts `<RoomView key={threadId} />` so navigating between threads resets the
 * composer draft and mutation error state automatically without a cleanup `useEffect`.
 */

import { useOutletContext, useParams } from "react-router";
import type { WorkspaceOutletContext } from "@/app/AppShell";
import type { ThreadId, UserId } from "@/domain/thread";
import type { RoomGateway } from "./contracts";
import { MessageComposer } from "./MessageComposer";
import { MessageList } from "./MessageList";
import { useRoomController } from "./useRoomController";

export interface RoomPageProps {
  readonly currentUserId: UserId;
  readonly roomGateway?: RoomGateway;
}

interface RoomViewProps {
  readonly threadId: ThreadId;
  readonly currentUserId: UserId;
  readonly roomGateway?: RoomGateway;
  readonly onOpenJoin: () => void;
}

function RoomView({
  threadId,
  currentUserId,
  roomGateway,
  onOpenJoin,
}: RoomViewProps) {
  const room = useRoomController(threadId, currentUserId, {
    gateway: roomGateway,
  });

  return (
    <section
      aria-label="Thread conversation"
      className="flex min-h-0 flex-1 flex-col"
    >
      <MessageList
        messages={room.messages}
        feedState={room.feedState}
        isEmpty={room.isEmpty}
        onRetry={room.retryLoadMessages}
        onOpenJoin={onOpenJoin}
      />

      <MessageComposer
        sendState={room.sendState}
        canSend={room.canSendMessage}
        onSend={room.sendMessage}
        onEdit={room.clearSendError}
      />
    </section>
  );
}

export function RoomPage({ currentUserId, roomGateway }: RoomPageProps) {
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
      onOpenJoin={openJoinModal}
    />
  );
}
