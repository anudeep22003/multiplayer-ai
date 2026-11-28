/**
 * Presentation layer — compact form for creating a new thread in the Lobby sidebar.
 *
 * Responsibilities:
 * - Trap ephemeral `title` draft input in local component state.
 * - Submit via `onCreate(title)`; clear draft only when `onCreate` resolves `true`.
 * - Call `onEdit()` on input changes to clear prior creation errors.
 * - Render inline `role="alert"` when `createState.status === "failed"`.
 */

import type { CreateThreadState } from "./lobby.contracts";

export interface CreateThreadFormProps {
  readonly createState: CreateThreadState;
  readonly canCreate: boolean;
  readonly onCreate: (title: string) => Promise<boolean>;
  readonly onEdit: () => void;
}

export function CreateThreadForm(_props: CreateThreadFormProps) {
  // TODO(phase-2): Implement accessible <form> with shadcn Input + Button.
  return (
    <form aria-label="Create thread">
      <p className="text-xs text-muted-foreground">
        TODO(phase-2): CreateThreadForm scaffold
      </p>
    </form>
  );
}
