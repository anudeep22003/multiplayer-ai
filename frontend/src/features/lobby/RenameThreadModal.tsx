/**
 * Presentation layer — modal dialog for renaming a thread.
 *
 * Hosted once at `AppShell` level so desktop and mobile sidebars share a single
 * Radix Dialog portal. The inner form is keyed on `target.id` to initialize draft
 * input cleanly without a synchronizing `useEffect`.
 */

import { type SubmitEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MAX_THREAD_TITLE_LENGTH } from "@/domain/thread";
import type {
  LobbyController,
  RenameTarget,
  RenameThreadState,
} from "./contracts";
import { validateThreadTitle } from "./model";

export interface RenameThreadModalProps {
  readonly controller: LobbyController;
}

interface RenameThreadFormProps {
  readonly target: RenameTarget;
  readonly renameState: RenameThreadState;
  readonly onRename: (title: string) => Promise<boolean>;
  readonly onCancel: () => void;
  readonly onEdit: () => void;
}

function RenameThreadForm({
  target,
  renameState,
  onRename,
  onCancel,
  onEdit,
}: RenameThreadFormProps) {
  const [draft, setDraft] = useState(target.title);
  const [hasEdited, setHasEdited] = useState(false);

  const isRenaming = renameState.status === "renaming";
  const validation = validateThreadTitle(draft);
  const isUnchanged =
    validation.status === "valid" && validation.trimmed === target.title;
  const canSave = !isRenaming && validation.status === "valid" && !isUnchanged;

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) {
      return;
    }

    void onRename(draft);
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <div className="space-y-2">
        <label
          htmlFor="rename-thread-title"
          className="block text-sm font-medium"
        >
          Thread name
        </label>
        <Input
          id="rename-thread-title"
          name="title"
          placeholder="Enter a thread name"
          maxLength={MAX_THREAD_TITLE_LENGTH}
          autoComplete="off"
          autoFocus
          disabled={isRenaming}
          aria-invalid={hasEdited && validation.status === "invalid"}
          value={draft}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setDraft(event.target.value);
            setHasEdited(true);
            onEdit();
          }}
        />

        {hasEdited && validation.status === "invalid" && (
          <p className="text-xs text-destructive">{validation.message}</p>
        )}
      </div>

      {renameState.status === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          {renameState.message}
        </p>
      )}

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={isRenaming}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={!canSave}>
          {isRenaming ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameThreadModal({ controller }: RenameThreadModalProps) {
  const target = controller.renameTarget;

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) {
          controller.closeRenameModal();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename thread</DialogTitle>
          <DialogDescription>
            Choose a new name for this shared thread. Everyone in the thread
            will see the update.
          </DialogDescription>
        </DialogHeader>

        {target && (
          <RenameThreadForm
            key={target.id}
            target={target}
            renameState={controller.renameState}
            onRename={controller.renameThread}
            onCancel={controller.closeRenameModal}
            onEdit={controller.clearRenameError}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
