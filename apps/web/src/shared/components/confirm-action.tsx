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
  readonly onConfirm: () => void;
  readonly isPending?: boolean;
}

/**
 * ConfirmDialog (spec 019 AC-09): role alertdialog, focus starts on "Cancelar", confirming sends
 * exactly one request, and Radix returns focus to the element that opened it.
 */
export function ConfirmDialog({ isOpen, onOpenChange, title, description, confirmLabel, onConfirm, isPending = false }: ConfirmDialogProps): ReactElement {
  const { t } = useTranslation();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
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
            <Button ref={cancelRef} type="button" variant="outline">
              {t("confirm.cancel")}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={isPending}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface ConfirmActionProps {
  readonly triggerLabel: string;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly isPending?: boolean;
}

/** A button that opens a ConfirmDialog for one destructive action. */
export function ConfirmAction({ triggerLabel, ...dialog }: ConfirmActionProps): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => { setIsOpen(true); }}>
        {triggerLabel}
      </Button>
      <ConfirmDialog isOpen={isOpen} onOpenChange={setIsOpen} {...dialog} />
    </>
  );
}
