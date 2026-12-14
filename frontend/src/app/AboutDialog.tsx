/**
 * Presentation layer — modal showing the Multiplayer AI onboarding guide,
 * triggered from the `?` button in `WorkspaceHeader`.
 */

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AppGuideContent } from "./AppGuideContent";

export interface AboutDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function AboutDialog({ open, onOpenChange }: AboutDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>About Multiplayer AI</DialogTitle>
          <DialogDescription>
            Shared AI chat rooms with your friends.
          </DialogDescription>
        </DialogHeader>

        <AppGuideContent />
      </DialogContent>
    </Dialog>
  );
}
