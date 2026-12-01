/**
 * View-Model / Orchestration hook for the Join Thread modal (zero `useEffect`s).
 *
 * Abstraction purpose:
 * - Coordinates URL query state (`?jt=<token>`), local modal open/draft state,
 *   `POST /threads/join` mutation, and `thread.joined` event emission.
 * - Derives `isOpen` and initial `tokenInput` directly during render so deep links
 *   like `/?jt=<token>` auto-open and pre-fill the modal with zero effect syncing.
 */

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useAppEventBus } from "@/app/AppRuntimeContext";
import type { InviteToken } from "@/domain/thread";
import { joinApi } from "./api";
import {
  JOIN_TOKEN_PARAM,
  type JoinController,
  type JoinEvent,
  type JoinGateway,
} from "./contracts";
import { selectJoinSubmitState, validateInviteToken } from "./model";

export interface UseJoinControllerOptions {
  readonly gateway?: JoinGateway;
  readonly eventBus?: { emit(event: JoinEvent): void };
}

export function useJoinController(
  options: UseJoinControllerOptions = {},
): JoinController {
  const defaultEventBus = useAppEventBus();
  const gateway = options.gateway ?? joinApi;
  const eventBus = options.eventBus ?? defaultEventBus;

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [isManuallyOpen, setIsManuallyOpen] = useState(false);
  // `null` means the user has not edited the input yet, so it falls back to `?jt=`.
  const [draftToken, setDraftToken] = useState<string | null>(null);

  const urlToken = searchParams.get(JOIN_TOKEN_PARAM);
  const isOpen = isManuallyOpen || urlToken !== null;
  const tokenInput = draftToken ?? urlToken ?? "";
  const validation = validateInviteToken(tokenInput);

  const joinMutation = useMutation({
    mutationFn: (inviteToken: InviteToken) => gateway.joinThread(inviteToken),
    onSuccess: (thread) => {
      // Broadcast the joined thread so Lobby updates its sidebar without importing Join.
      eventBus.emit({ type: "thread.joined", thread });

      setIsManuallyOpen(false);
      setDraftToken(null);
      // Navigating to `/t/:id` naturally drops `?jt=` from the browser URL.
      navigate(`/t/${thread.id}`);
    },
  });

  function open() {
    if (joinMutation.isError) {
      joinMutation.reset();
    }

    setDraftToken("");
    setIsManuallyOpen(true);
  }

  function close() {
    setIsManuallyOpen(false);
    setDraftToken(null);

    if (joinMutation.isError) {
      joinMutation.reset();
    }

    // Strip `?jt=` when dismissing an auto-opened invite link so it doesn't reopen.
    if (urlToken !== null) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete(JOIN_TOKEN_PARAM);
      setSearchParams(nextParams, { replace: true });
    }
  }

  function setTokenInput(value: string) {
    setDraftToken(value);

    if (joinMutation.isError) {
      joinMutation.reset();
    }
  }

  async function join(): Promise<void> {
    if (validation.status !== "valid" || joinMutation.isPending) {
      return;
    }

    try {
      await joinMutation.mutateAsync(validation.token);
    } catch {
      // Failure state is captured on `joinMutation` for `selectJoinSubmitState`.
    }
  }

  const submitState = selectJoinSubmitState(joinMutation);

  return {
    isOpen,
    tokenInput,
    validation,
    submitState,
    canJoin: validation.status === "valid" && submitState.status !== "joining",
    open,
    close,
    setTokenInput,
    join,
  };
}
