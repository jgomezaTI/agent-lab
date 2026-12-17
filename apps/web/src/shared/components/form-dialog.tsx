import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@agentlab/ui/components/dialog";
import { useCallback, useMemo, useRef, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FormDialogContext, type FormDialogControls, type FormDialogState } from "../hooks/use-form-dialog";
import { ConfirmDialog } from "./confirm-action";
import { useHistoryGuard } from "../hooks/use-history-guard";
import { useSaveOutcome, type SavedEntity } from "../hooks/use-success-toast";

const FIELD = "input:not([type='hidden']):not(:disabled), select:not(:disabled), textarea:not(:disabled)";

/** Initial focus (FR-009): a field marked data-autofocus, else the first enabled field, never the close button. */
function focusFirstField(content: HTMLElement | null): void {
  const target = content?.querySelector<HTMLElement>("[data-autofocus]") ?? content?.querySelector<HTMLElement>(FIELD) ?? content;
  target?.focus();
}

export interface FormDialogProps {
  readonly dialog: FormDialogState;
  readonly title: string;
  readonly description?: string | undefined;
  readonly size: "sm" | "md";
  readonly entity: SavedEntity;
  readonly children: ReactNode;
}

/**
 * Shared form dialog (spec 022 FR-001): controlled Radix dialog with a header, the form (ModalForm/FormBody/FormActions)
 * and, when the form is dirty, a nested discard confirmation (FR-010): rendered inside the content, so Radix stacks it
 * above and Escape closes only the confirmation. "Seguir editando" restores focus; "Descartar" closes both. No business logic inside.
 */
export function FormDialog({ dialog, title, description, size, entity, children }: FormDialogProps): ReactElement {
  const { t } = useTranslation();
  const contentRef = useRef<HTMLDivElement>(null);
  const { saved, failed } = useSaveOutcome(dialog, entity);
  useHistoryGuard(dialog);
  const { isOpen, isBusy, isDiscardOpen, requestClose, discard: discardNow, keepEditing, setDirty, setBusy, returnFocus } = dialog;
  const controls = useMemo<FormDialogControls>(() => ({ isBusy, requestClose, setDirty, setBusy, saved, failed }), [isBusy, requestClose, setDirty, setBusy, saved, failed]);
  const discard = useCallback((): Promise<void> => {
    discardNow();
    return Promise.resolve();
  }, [discardNow]);
  const described = description === undefined ? { "aria-describedby": undefined } : {};
  return (
    <Dialog open={isOpen} onOpenChange={(isNextOpen) => { if (!isNextOpen) requestClose(); }}>
      <DialogContent
        ref={contentRef}
        size={size}
        aria-modal="true"
        closeLabel={t("formDialog.close")}
        className="group/form-dialog"
        data-busy={isBusy ? "true" : undefined}
        {...described}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusFirstField(contentRef.current);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <div className="flex flex-col gap-1 border-b border-transparent px-6 py-4 pr-12 group-data-[scroll-top=false]/form-dialog:border-border">
          <DialogTitle className="text-base font-semibold leading-6 tracking-title">{title}</DialogTitle>
          {description === undefined ? null : <DialogDescription>{description}</DialogDescription>}
        </div>
        <FormDialogContext.Provider value={controls}>{children}</FormDialogContext.Provider>
        <ConfirmDialog
          isOpen={isDiscardOpen}
          onOpenChange={(isNextOpen) => { if (!isNextOpen) keepEditing(); }}
          title={t("formDialog.discard.title")}
          description={t("formDialog.discard.description")}
          cancelLabel={t("formDialog.discard.keep")}
          confirmLabel={t("formDialog.discard.confirm")}
          onConfirm={discard}
          onReturnFocus={(opener) => {
            // "Seguir editando" puts focus back where it was in the form; after a click on the overlay or a held
            // Back/Forward nothing in the form had focus, so the first field takes it (AC-07).
            const content = contentRef.current;
            if (content === null) return;
            if (opener !== null && content.contains(opener)) opener.focus();
            else focusFirstField(content);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
