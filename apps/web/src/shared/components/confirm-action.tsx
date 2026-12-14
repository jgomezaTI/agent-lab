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
}

/**
 * ConfirmDialog (spec 019 AC-09): role alertdialog, focus starts on "Cancelar", confirming sends
 * exactly one request, and Radix returns focus to the element that opened it.
 */
export function ConfirmDialog({ isOpen, onOpenChange, title, description, confirmLabel, onConfirm, isPending = false }: ConfirmDialogProps): ReactElement {
  const { t } = useTranslation();
  const [isSending, setIsSending] = useState(false);
  const isBusy = isPending || isSending;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={isOpen} onOpenChange={(isNextOpen) => { if (!isBusy) onOpenChange(isNextOpen); }}>
      <DialogContent
        role="alertdialog"
        closeLabel={t("confirm.cancel")}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          cancelRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          openerRef.current?.focus();
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button ref={cancelRef} type="button" variant="outline" disabled={isBusy}>
              {t("confirm.cancel")}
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
            {isBusy ? t("confirm.pending") : confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
