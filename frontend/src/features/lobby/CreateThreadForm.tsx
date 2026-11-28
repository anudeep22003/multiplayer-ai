/**
 * Presentation layer — compact form for creating a new thread in the Lobby sidebar.
 *
 * Traps ephemeral draft input (`title`) locally and clears it only when `onCreate`
 * resolves `true`, avoiding a synchronizing `useEffect` and preserving drafts on error.
 */

import { Plus } from "lucide-react";
import { type SubmitEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CreateThreadState } from "./lobby.contracts";

export interface CreateThreadFormProps {
  readonly createState: CreateThreadState;
  readonly canCreate: boolean;
  readonly onCreate: (title: string) => Promise<boolean>;
  readonly onEdit: () => void;
}

export function CreateThreadForm({
  createState,
  canCreate,
  onCreate,
  onEdit,
}: CreateThreadFormProps) {
  const [title, setTitle] = useState("");
  const isCreating = createState.status === "creating";

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    const created = await onCreate(title);
    if (created) {
      setTitle("");
    }
  }

  return (
    <form
      aria-label="Create thread"
      className="space-y-2"
      onSubmit={handleSubmit}
    >
      <div className="flex gap-2">
        <label htmlFor="new-thread-title" className="sr-only">
          New thread title
        </label>
        <Input
          id="new-thread-title"
          name="title"
          placeholder="New thread title…"
          className="h-8 bg-background text-sm dark:bg-background"
          disabled={!canCreate}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            onEdit();
          }}
        />
        <Button
          type="submit"
          size="sm"
          disabled={!canCreate}
          aria-label="Create thread"
        >
          <Plus className="size-4" />
          <span>{isCreating ? "Creating…" : "New"}</span>
        </Button>
      </div>

      {createState.status === "failed" && (
        <p role="alert" className="text-xs text-destructive">
          {createState.message}
        </p>
      )}
    </form>
  );
}
