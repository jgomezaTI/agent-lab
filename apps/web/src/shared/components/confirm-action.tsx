import { Button } from "@agentlab/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@agentlab/ui/components/dialog";
import { useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface ConfirmDialogProps {
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  /** Resolves when the request settles; the dialog stays open and disabled until then (FR-011). */
  readonly onConfirm: () => Promise<unknown>;
  readonly isPending?: boolean;
  /** Label of the safe button (and the close button); defaults to "Cancelar". The discard flow uses "Seguir editando" (spec 022 FR-010). */
  readonly cancelLabel?: string | undefined;
  /** Label of the confirm button while the action runs; defaults to the shared pending text. */
  readonly pendingLabel?: string | undefined;
  /** Where focus goes on close; defaults to the element focused when it opened. The discard flow sends it back into the form (spec 022 AC-07). */
  readonly onReturnFocus?: ((opener: HTMLElement | null) => void) | undefined;
}

/**
 * ConfirmDialog (spec 019 AC-09): role alertdialog, focus starts on "Cancelar", confirming sends
 * exactly one request, and Radix returns focus to the element that opened it.
 */
export function ConfirmDialog({ isOpen, onOpenChange, title, description, confirmLabel, onConfirm, isPending = false, cancelLabel, pendingLabel, onReturnFocus }: ConfirmDialogProps): ReactElement {
  const { t } = useTranslation();
  const cancelText = cancelLabel ?? t("confirm.cancel");
  const pendingText = pendingLabel ?? t("confirm.pending");
  const [isSending, setIsSending] = useState(false);
  const isBusy = isPending || isSending;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={isOpen} onOpenChange={(isNextOpen) => { if (!isBusy) onOpenChange(isNextOpen); }}>
      <DialogContent
        role="alertdialog"
        size="confirm"
        aria-modal="true"
        closeLabel={cancelText}
        onKeyDown={(event) => {
          // Radix listens for Escape only once this layer is the highest, which happens in an effect
          // shortly after the confirmation opens. An Escape pressed in that gap would be lost, so the
          // confirmation handles it here as well; closing twice is harmless.
          if (event.key !== "Escape" || isBusy) return;
          event.preventDefault();
          onOpenChange(false);
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          cancelRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (onReturnFocus === undefined) openerRef.current?.focus();
          else onReturnFocus(openerRef.current);
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button ref={cancelRef} type="button" variant="outline" disabled={isBusy}>
              {cancelText}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={isBusy}
            aria-busy={isBusy}
            onClick={() => {
              setIsSending(true);
              void onConfirm().finally(() => {
                setIsSending(false);
                onOpenChange(false);
              });
            }}
          >
            {isBusy ? pendingText : confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
