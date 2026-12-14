import { Button } from "@agentlab/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@agentlab/ui/components/dialog";
import { useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface ConfirmActionProps {
  readonly triggerLabel: string;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly isPending?: boolean;
}

/**
 * Destructive action behind a ConfirmDialog (spec 019 AC-09): role alertdialog, focus starts on
 * "Cancelar", confirming sends exactly one request, and focus goes back to the trigger on close.
 */
export function ConfirmAction({ triggerLabel, title, description, confirmLabel, onConfirm, isPending = false }: ConfirmActionProps): ReactElement {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent
        role="alertdialog"
        closeLabel={t("confirm.cancel")}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelRef.current?.focus();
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
              setIsOpen(false);
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
