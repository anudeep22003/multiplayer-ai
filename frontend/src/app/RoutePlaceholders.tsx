/**
 * Temporary main-pane views until Slice 3 replaces `ThreadRoomPlaceholder`:
 * - `/`            -> `WorkspaceEmptyPane`
 * - `/t/:threadId` -> `ThreadRoomPlaceholder` (replaced in Commit 3)
 */

import { useParams } from "react-router";

export function WorkspaceEmptyPane() {
  return (
    <section className="grid flex-1 place-items-center p-6 text-center">
      <div className="max-w-sm space-y-2">
        <h2 className="text-lg font-semibold tracking-tight">
          Welcome to Multiplayer AI
        </h2>
        <p className="text-sm text-muted-foreground">
          Select a thread from the sidebar, create a new one, or click Join with
          an invite token.
        </p>
      </div>
    </section>
  );
}

export function ThreadRoomPlaceholder() {
  const { threadId } = useParams();

  // TODO(slice-3): Replace with RoomPage + useRoomController.
  return (
    <section className="grid flex-1 place-items-center p-6 text-center">
      <div className="max-w-sm space-y-2">
        <h2 className="text-base font-semibold tracking-tight">Thread Room</h2>
        <p className="text-sm text-muted-foreground">
          Thread room placeholder for{" "}
          <span className="font-mono text-xs text-foreground">
            {threadId ?? "unknown thread"}
          </span>{" "}
          (Slice 3)
        </p>
      </div>
    </section>
  );
}
