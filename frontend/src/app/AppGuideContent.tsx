/**
 * Presentation layer — shared onboarding guide rendered on the login page,
 * the empty workspace pane (`/`), and the logged-in `?` About modal.
 */

import { ExternalLink, Star } from "lucide-react";

export const GITHUB_REPO_URL = "https://github.com/anudeep22003/multiplayer-ai";
export const GITHUB_PROFILE_URL = "https://github.com/anudeep22003";

const HOW_IT_WORKS_STEPS = [
  "Create a thread and share the invite link with your friends.",
  "Message each other in real time.",
  "Trigger Ask AI whenever you want AI to help out with something.",
] as const;

const USE_CASES = [
  "Text-based games",
  "Discussing a startup idea together",
  "Long-distance relationship games",
] as const;

export function AppGuideContent() {
  return (
    <div className="space-y-5 text-sm">
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          How it works
        </h3>
        <ol className="space-y-2">
          {HOW_IT_WORKS_STEPS.map((step, index) => (
            <li key={step} className="flex items-start gap-2.5">
              <span
                aria-hidden="true"
                className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
              >
                {index + 1}
              </span>
              <span className="text-foreground/90">{step}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Ideas to try
        </h3>
        <ul className="flex flex-wrap gap-2">
          {USE_CASES.map((useCase) => (
            <li
              key={useCase}
              className="rounded-full border bg-muted/50 px-3 py-1 text-xs text-foreground/90"
            >
              {useCase}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2 border-t pt-4 text-xs text-muted-foreground">
        <p className="flex flex-wrap items-center gap-1.5">
          <Star className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>
            Completely open source —{" "}
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-4 hover:text-primary"
            >
              check it out on GitHub
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
            . Would be great if you can give it a star!
          </span>
        </p>

        <p>
          Want to self-host? You can find my email on{" "}
          <a
            href={GITHUB_PROFILE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-4 hover:text-primary"
          >
            my GitHub
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>{" "}
          — send me a note and I&apos;ll send you the instructions.
        </p>
      </div>
    </div>
  );
}
