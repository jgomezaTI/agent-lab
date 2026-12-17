import { Button } from "@agentlab/ui/components/button";
import type { ReactElement, ReactNode } from "react";
import type { FormDialogState } from "../hooks/use-form-dialog";

interface FormDialogTriggerProps {
  readonly dialog: Pick<FormDialogState, "open">;
  readonly children: ReactNode;
  readonly variant?: "default" | "outline";
  /** The view's header trigger: receives focus when the trigger that opened the dialog is gone (FR-009). */
  readonly isFallback?: boolean;
}

/** Replaces CreateTrigger (spec 022 FR-015): a plain button with aria-haspopup="dialog" and no aria-expanded/aria-controls. */
export function FormDialogTrigger({ dialog, children, variant = "default", isFallback = false }: FormDialogTriggerProps): ReactElement {
  const fallback = isFallback ? { "data-form-dialog-fallback": "" } : {};
  return (
    <Button
      type="button"
      variant={variant}
      aria-haspopup="dialog"
      {...fallback}
      onClick={(event) => {
        dialog.open(event.currentTarget);
      }}
    >
      {children}
    </Button>
  );
}
