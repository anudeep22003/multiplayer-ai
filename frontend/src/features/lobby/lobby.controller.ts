/**
 * View-Model / Orchestration layer for the Lobby feature (zero `useEffect`s).
 *
 * Abstraction purpose:
 * - Joins server cache (TanStack Query), URL route state (react-router), and pure
 *   domain derivation (`deriveLobbyViewState`) into the single `LobbyController`
 *   contract consumed by dumb UI components.
 * - Accepts an injectable `LobbyGateway` (defaulting to `lobbyApi`) so browser
 *   tests can exercise the real hook + QueryClient + router without mocking Axios.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMatch, useNavigate } from "react-router";
import { lobbyApi, lobbyQueryKeys, upsertThreadInList } from "./lobby.api";
import type {
  LobbyController,
  LobbyGateway,
  Thread,
  ThreadId,
  UserId,
} from "./lobby.contracts";
import { deriveLobbyViewState } from "./lobby.model";

// COMMENT: Shouldnt a hook file be named useLobbyController unlike lobby.controller.ts?
export function useLobbyController(
  userId: UserId,
  gateway: LobbyGateway = lobbyApi,
): LobbyController {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // `useMatch` reads the active thread ID from the URL even though AppShell mounts
  // at the parent layout route above `/t/:threadId`.
  const threadMatch = useMatch("/t/:threadId");
  const activeThreadId = threadMatch?.params.threadId ?? null;

  const threadsQuery = useQuery({
    queryKey: lobbyQueryKeys.list(userId),
    queryFn: ({ signal }) => gateway.listThreads(signal),
  });

  const createMutation = useMutation({
    mutationFn: (title?: string) => gateway.createThread(title),
    onSuccess: (createdThread) => {
      // Project the newly created thread directly into TanStack Query's cache so
      // the sidebar updates immediately without an extra GET /threads round-trip.
      queryClient.setQueryData<ReadonlyArray<Thread>>(
        lobbyQueryKeys.list(userId),
        (existing) => upsertThreadInList(existing, createdThread),
      );

      navigate(`/t/${createdThread.id}`);
    },
  });

  function selectThread(threadId: ThreadId) {
    navigate(`/t/${threadId}`);
  }

  async function createThread(title?: string): Promise<boolean> {
    if (createMutation.isPending) {
      return false;
    }

    try {
      await createMutation.mutateAsync(title?.trim() || undefined);
      return true;
    } catch {
      // Rejection is already captured on `createMutation.isError`/`error` for
      // `deriveLobbyViewState`; returning `false` tells the form to keep its draft.
      return false;
    }
  }

  function openJoinThread() {
    navigate("/j");
  }

  function retryLoadThreads() {
    void threadsQuery.refetch();
  }

  function clearCreateError() {
    if (createMutation.isError) {
      createMutation.reset();
    }
  }

  // COMMENT: This indirection should go away and we hopefully simplify if we go with my comments
  const viewState = deriveLobbyViewState({
    threads: threadsQuery.data ?? [],
    activeThreadId,
    listRequest: threadsQuery,
    createRequest: createMutation,
  });

  return {
    ...viewState,
    selectThread,
    createThread,
    openJoinThread,
    retryLoadThreads,
    clearCreateError,
  };
}
