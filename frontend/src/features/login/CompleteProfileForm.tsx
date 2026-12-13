import { type SubmitEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface CompleteProfileFormProps {
  readonly defaultUsername: string;
  readonly submitting: boolean;
  readonly error?: string;
  readonly onSubmit: (username: string) => void;
  readonly onEdit: () => void;
  readonly onSignOut: () => void;
}

export function CompleteProfileForm({
  defaultUsername,
  submitting,
  error,
  onSubmit,
  onEdit,
  onSignOut,
}: CompleteProfileFormProps) {
  const [username, setUsername] = useState(defaultUsername);

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(username);
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Choose your username
        </h1>
        <p className="text-sm text-muted-foreground">
          Pick a single-word handle others will see in threads.
        </p>
      </div>

      <form className="space-y-5" onSubmit={handleSubmit}>
        <div className="space-y-2">
          <label className="block text-sm font-medium" htmlFor="username">
            Username
          </label>
          <Input
            id="username"
            name="username"
            autoComplete="username"
            className="h-10 bg-background dark:bg-background"
            disabled={submitting}
            value={username}
            onChange={(event) => {
              setUsername(event.target.value);
              onEdit();
            }}
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="space-y-2">
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? "Saving…" : "Continue"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            disabled={submitting}
            onClick={onSignOut}
          >
            Sign out
          </Button>
        </div>
      </form>
    </div>
  );
}
