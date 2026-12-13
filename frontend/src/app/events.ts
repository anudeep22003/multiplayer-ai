/**
 * Top-level union of cross-feature domain events carried on the central `EventBus`.
 *
 * Features declare ONLY the events they produce; the app root composes them here
 * so dependency arrows point strictly downward (`app/` -> `features/` -> `lib/`).
 */

import type { JoinEvent } from "@/features/join/contracts";
import type { RoomEvent } from "@/features/room/contracts";

export type SessionEvent =
  | { readonly type: "session.signed_out" }
  | { readonly type: "session.expired" };

export type AppEvent = JoinEvent | RoomEvent | SessionEvent;
