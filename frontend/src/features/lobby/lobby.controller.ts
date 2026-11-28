/**
 * View-Model / Orchestration layer for the Lobby feature (zero `useEffect`s).
 *
 * Responsibilities:
 * - Derive `activeThreadId` from router URL state (`useMatch("/t/:threadId")`).
 * - Read threads from TanStack Query (`lobbyQueryKeys.list(userId)`).
 * - Create threads via `useMutation`, updating the threads query cache with
 *   `upsertThreadInList` and navigating to `/t/:threadId` on success.
 * - Map query/mutation snapshots through `lobby.model.ts` selectors and expose
 *   the flat `LobbyController` interface to `LobbySidebar`.
 */

import { lobbyApi } from "./lobby.api";
import type { LobbyController, LobbyGateway, UserId } from "./lobby.contracts";

export function useLobbyController(
  _userId: UserId,
  _gateway: LobbyGateway = lobbyApi,
): LobbyController {
  // TODO(phase-2):
  // 1. Derive activeThreadId via useMatch("/t/:threadId").
  // 2. Read threads via useQuery({ queryKey: lobbyQueryKeys.list(userId), queryFn }).
  // 3. Create thread via useMutation (onSuccess: upsertThreadInList + navigate("/t/:id")).
  // 4. Derive view models & capabilities via lobby.model.ts selectors and return LobbyController.
  throw new Error("Not implemented: useLobbyController");
}
