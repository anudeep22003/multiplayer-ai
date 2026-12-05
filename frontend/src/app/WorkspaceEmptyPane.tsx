/** Empty workspace state rendered at `/` when no thread is selected. */

export function WorkspaceEmptyPane() {
  return (
    <section className="grid flex-1 place-items-center p-6 text-center">
      <div className="max-w-sm space-y-2">
        <h2 className="text-lg font-semibold tracking-tight">
          Welcome to Multiplayer AI
        </h2>
        <p className="text-sm text-muted-foreground">
          Select a thread from the sidebar, create a new one, or click Join with
          an invite token.
        </p>
      </div>
    </section>
  );
}
