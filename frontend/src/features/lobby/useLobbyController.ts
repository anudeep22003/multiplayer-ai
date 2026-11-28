/**
 * View-Model / Orchestration hook for the Lobby feature (zero `useEffect`s).
 *
 * Abstraction purpose:
 * - Joins server cache (TanStack Query), URL route state (react-router), and pure
 *   selectors (`model.ts`) into the flat `LobbyController` contract consumed by UI.
 * - Accepts optional `gateway` (for test injection without mocking Axios) and
 *   `onNavigate` (so shells like a mobile drawer can close on route changes
 *   without wrapping callbacks inside presentation components).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMatch, useNavigate } from "react-router";
import { lobbyApi, lobbyQueryKeys, upsertThreadInList } from "./api";
import type {
  LobbyController,
  LobbyGateway,
  Thread,
  ThreadId,
  UserId,
} from "./contracts";
import {
  selectCreateThreadState,
  selectLobbyLoadState,
  selectThreadSummaries,
} from "./model";

export interface UseLobbyControllerOptions {
  readonly gateway?: LobbyGateway;
  readonly onNavigate?: () => void;
}

export function useLobbyController(
  userId: UserId,
  options: UseLobbyControllerOptions = {},
): LobbyController {
  const gateway = options.gateway ?? lobbyApi;
  const onNavigate = options.onNavigate;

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
      onNavigate?.();
    },
  });

  function selectThread(threadId: ThreadId) {
    navigate(`/t/${threadId}`);
    onNavigate?.();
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
      // `selectCreateThreadState`; returning `false` tells the form to keep its draft.
      return false;
    }
  }

  function openJoinThread() {
    navigate("/j");
    onNavigate?.();
  }

  function retryLoadThreads() {
    void threadsQuery.refetch();
  }

  function clearCreateError() {
    if (createMutation.isError) {
      createMutation.reset();
    }
  }

  const loadState = selectLobbyLoadState(threadsQuery);
  const createState = selectCreateThreadState(createMutation);
  const threads = selectThreadSummaries(
    threadsQuery.data ?? [],
    activeThreadId,
  );

  return {
    threads,
    activeThreadId,
    loadState,
    createState,
    canCreateThread: createState.status !== "creating",
    isEmpty: loadState.status === "ready" && threads.length === 0,
    selectThread,
    createThread,
    openJoinThread,
    retryLoadThreads,
    clearCreateError,
  };
}
