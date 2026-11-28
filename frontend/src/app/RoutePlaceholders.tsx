/**
 * Slice 1 main-pane views for the route tree:
 * - `/`               -> `WorkspaceEmptyPane` (stays in final app)
 * - `/t/:threadId`    -> `ThreadRoomPlaceholder` (replaced in Slice 3)
 * - `/j`, `/j/:token` -> `JoinThreadPlaceholder` (replaced in Slice 2)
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
          Select a thread from the sidebar, create a new one, or join using an
          invite link.
        </p>
      </div>
    </section>
  );
}

export function ThreadRoomPlaceholder() {
  const { threadId } = useParams();

  // TODO(slice-3): Replace with ThreadRoom + useThreadRoomController.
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

export function JoinThreadPlaceholder() {
  const { inviteToken } = useParams();

  // TODO(slice-2): Replace with JoinThread + useJoinThreadController.
  return (
    <section className="grid flex-1 place-items-center p-6 text-center">
      <div className="max-w-sm space-y-2">
        <h2 className="text-base font-semibold tracking-tight">Join Thread</h2>
        <p className="text-sm text-muted-foreground">
          Join thread placeholder
          {inviteToken ? ` (prefilled token: ${inviteToken})` : ""} (Slice 2)
        </p>
      </div>
    </section>
  );
}
