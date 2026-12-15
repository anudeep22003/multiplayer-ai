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
import { useState } from "react";
import { useMatch, useNavigate } from "react-router";
import type { Thread, ThreadId, UserId } from "@/domain/thread";
import {
  lobbyApi,
  lobbyQueryKeys,
  renameThreadInList,
  upsertThreadInList,
} from "./api";
import type { LobbyController, LobbyGateway } from "./contracts";
import {
  selectCreateThreadState,
  selectLobbyLoadState,
  selectRenameThreadState,
  selectThreadSummaries,
  validateThreadTitle,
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
  const [renameTargetId, setRenameTargetId] = useState<ThreadId | null>(null);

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

  const renameMutation = useMutation({
    mutationFn: ({
      threadId,
      title,
    }: {
      readonly threadId: ThreadId;
      readonly title: string;
    }) => gateway.renameThread(threadId, title),
    onSuccess: (renamedThread) => {
      queryClient.setQueryData<ReadonlyArray<Thread>>(
        lobbyQueryKeys.list(userId),
        (existing) =>
          renameThreadInList(existing, renamedThread.id, renamedThread.title),
      );
      setRenameTargetId(null);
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

  function openRenameModal(threadId: ThreadId) {
    renameMutation.reset();
    setRenameTargetId(threadId);
  }

  function closeRenameModal() {
    if (renameMutation.isPending) {
      return;
    }

    renameMutation.reset();
    setRenameTargetId(null);
  }

  async function renameThread(title: string): Promise<boolean> {
    if (!renameTargetId || renameMutation.isPending) {
      return false;
    }

    const validation = validateThreadTitle(title);
    if (validation.status !== "valid") {
      return false;
    }

    try {
      await renameMutation.mutateAsync({
        threadId: renameTargetId,
        title: validation.trimmed,
      });
      return true;
    } catch {
      return false;
    }
  }

  function retryLoadThreads() {
    void threadsQuery.refetch();
  }

  function clearCreateError() {
    if (createMutation.isError) {
      createMutation.reset();
    }
  }

  function clearRenameError() {
    if (renameMutation.isError) {
      renameMutation.reset();
    }
  }

  const rawThreads = threadsQuery.data ?? [];
  const loadState = selectLobbyLoadState(threadsQuery);
  const createState = selectCreateThreadState(createMutation);
  const renameState = selectRenameThreadState(renameMutation);
  const threads = selectThreadSummaries(rawThreads, activeThreadId);
  const matchedThread =
    activeThreadId === null
      ? null
      : (rawThreads.find((thread) => thread.id === activeThreadId) ?? null);
  const activeThread = matchedThread
    ? {
        id: matchedThread.id,
        title: matchedThread.title,
        inviteToken: matchedThread.inviteToken,
      }
    : null;
  const matchedRenameThread =
    renameTargetId === null
      ? null
      : (rawThreads.find((thread) => thread.id === renameTargetId) ?? null);
  const renameTarget = matchedRenameThread
    ? { id: matchedRenameThread.id, title: matchedRenameThread.title }
    : null;

  return {
    threads,
    activeThreadId,
    activeThread,
    loadState,
    createState,
    renameTarget,
    renameState,
    canCreateThread: createState.status !== "creating",
    isEmpty: loadState.status === "ready" && threads.length === 0,
    selectThread,
    createThread,
    openRenameModal,
    closeRenameModal,
    renameThread,
    retryLoadThreads,
    clearCreateError,
    clearRenameError,
  };
}
