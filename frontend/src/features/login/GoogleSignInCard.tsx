import { Button } from "@/components/ui/button";

export interface GoogleSignInCardProps {
  readonly loading: boolean;
  readonly error?: string;
  readonly onSignInWithGoogle: () => void;
}

export function GoogleSignInCard({
  loading,
  error,
  onSignInWithGoogle,
}: GoogleSignInCardProps) {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Sign in to Multiplayer AI
        </h1>
        <p className="text-sm text-muted-foreground">
          Collaborate in shared AI chat threads with your team.
        </p>
      </div>

      <Button
        type="button"
        className="w-full"
        disabled={loading}
        onClick={onSignInWithGoogle}
      >
        {loading ? "Redirecting to Google…" : "Continue with Google"}
      </Button>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
