/**
 * Presentation layer — modal dialog for joining a thread with an invite token.
 *
 * Consumes only `JoinController` (no router, query, or API imports) and delegates
 * focus trapping, Escape-to-close, and ARIA semantics to the shadcn Radix Dialog.
 */

import { CheckCircle2, XCircle } from "lucide-react";
import type { SubmitEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { JoinController } from "./contracts";

export interface JoinModalProps {
  readonly controller: JoinController;
}

export function JoinModal({ controller }: JoinModalProps) {
  const isJoining = controller.submitState.status === "joining";

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void controller.join();
  }

  return (
    <Dialog
      open={controller.isOpen}
      onOpenChange={(open) => {
        if (!open) {
          controller.close();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Join a thread</DialogTitle>
          <DialogDescription>
            Paste an invite token from a friend to join their shared thread.
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label
              htmlFor="join-invite-token"
              className="block text-sm font-medium"
            >
              Invite token
            </label>
            <Input
              id="join-invite-token"
              name="inviteToken"
              placeholder="Paste invite token"
              autoComplete="off"
              spellCheck={false}
              disabled={isJoining}
              aria-invalid={controller.validation.status === "invalid"}
              value={controller.tokenInput}
              onChange={(event) => controller.setTokenInput(event.target.value)}
            />

            {controller.validation.status === "valid" && (
              <p className="flex items-center gap-1.5 text-xs text-success">
                <CheckCircle2 className="size-3.5 shrink-0" />
                <span>Valid token</span>
              </p>
            )}

            {controller.validation.status === "invalid" && (
              <p className="flex items-center gap-1.5 text-xs text-destructive">
                <XCircle className="size-3.5 shrink-0" />
                <span>{controller.validation.message}</span>
              </p>
            )}
          </div>

          {controller.submitState.status === "failed" && (
            <p role="alert" className="text-sm text-destructive">
              {controller.submitState.message}
            </p>
          )}

          <Button
            type="submit"
            className="w-full"
            disabled={!controller.canJoin}
          >
            {isJoining ? "Joining…" : "Join"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
