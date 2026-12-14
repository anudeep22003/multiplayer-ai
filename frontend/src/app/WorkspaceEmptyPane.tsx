/** Empty workspace state rendered at `/` when no thread is selected. */

import { AppGuideContent } from "./AppGuideContent";

export function WorkspaceEmptyPane() {
  return (
    <section className="flex flex-1 items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-lg space-y-6">
        <div className="space-y-2 text-center">
          <h2 className="text-xl font-semibold tracking-tight">
            Welcome to Multiplayer AI
          </h2>
          <p className="text-sm text-muted-foreground">
            Select a thread from the sidebar, create a new one, or click Join
            with an invite token.
          </p>
        </div>

        <div className="rounded-xl border bg-card p-6 text-card-foreground shadow-xs">
          <AppGuideContent />
        </div>
      </div>
    </section>
  );
}
