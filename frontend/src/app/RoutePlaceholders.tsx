/**
 * Slice 1 main-pane views for the route tree:
 * - `/`               -> `WorkspaceEmptyPane` (stays in final app)
 * - `/t/:threadId`    -> `ThreadRoomPlaceholder` (replaced in Slice 3)
 * - `/j`, `/j/:token` -> `JoinThreadPlaceholder` (replaced in Slice 2)
 */

import { useParams } from "react-router";

export function WorkspaceEmptyPane() {
  // TODO(phase-2): Polished empty workspace state.
  return (
    <section className="grid flex-1 place-items-center p-6 text-center text-sm text-muted-foreground">
      <p>Select a thread from the sidebar or create a new one.</p>
    </section>
  );
}

export function ThreadRoomPlaceholder() {
  const { threadId } = useParams();

  // TODO(slice-3): Replace with ThreadRoom + useThreadRoomController.
  return (
    <section className="grid flex-1 place-items-center p-6 text-center text-sm text-muted-foreground">
      <p>
        Thread room placeholder for {threadId ?? "unknown thread"} (Slice 3)
      </p>
    </section>
  );
}

export function JoinThreadPlaceholder() {
  const { inviteToken } = useParams();

  // TODO(slice-2): Replace with JoinThread + useJoinThreadController.
  return (
    <section className="grid flex-1 place-items-center p-6 text-center text-sm text-muted-foreground">
      <p>
        Join thread placeholder
        {inviteToken ? ` (prefilled token: ${inviteToken})` : ""} (Slice 2)
      </p>
    </section>
  );
}
