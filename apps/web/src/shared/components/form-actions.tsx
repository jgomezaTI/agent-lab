import { Button } from "@agentlab/ui/components/button";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../../icons";
import { useFormDialogControls } from "../hooks/use-form-dialog";

/**
 * A form's action row. Inside a FormDialog it is the fixed footer (spec 022 FR-006): muted band, "Cancelar" then the
 * primary action on the right, 8 px apart, both 36 px; "Cancelar" asks before discarding a dirty form (D-3).
 * A form rendered on its own (unit tests) gets a plain row with its own buttons only.
 */
export function FormActions({ children }: { readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const dialog = useFormDialogControls();
  if (dialog !== null) {
    return (
      <div className="form-dialog-footer flex items-center justify-end gap-2 border-t border-transparent bg-muted px-6 py-4 group-data-[scroll-bottom=false]/form-dialog:border-border">
        <Button
          type="button"
          variant="outline"
          aria-disabled={dialog.isBusy ? "true" : undefined}
          className="aria-disabled:cursor-not-allowed"
          onClick={dialog.requestClose}
        >
          {t("formDialog.cancel")}
        </Button>
        {children}
      </div>
    );
  }
  return <div className="mt-4 flex flex-wrap items-center gap-2">{children}</div>;
}

/**
 * The primary action of a form dialog (FR-012): while saving it stays focusable but aria-disabled, shows "Guardando…"
 * (or the form's own progress text) and swallows further clicks and Enter.
 */
export function SubmitButton({ children, pendingLabel }: { readonly children: ReactNode; readonly pendingLabel?: string | undefined }): ReactElement {
  const { t } = useTranslation();
  const isBusy = useFormDialogControls()?.isBusy === true;
  return (
    <Button
      type="submit"
      aria-disabled={isBusy ? "true" : undefined}
      aria-busy={isBusy ? "true" : undefined}
      className="aria-busy:aria-disabled:opacity-100 aria-disabled:cursor-not-allowed"
      onClick={(event) => {
        if (isBusy) event.preventDefault();
      }}
    >
      {isBusy ? <Icon name="loader" className="animate-spin motion-reduce:animate-none" /> : null}
      {isBusy ? (pendingLabel ?? t("formDialog.saving")) : children}
    </Button>
  );
}
