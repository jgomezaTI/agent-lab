import { Button } from "@agentlab/ui/components/button";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCreateSectionControls } from "../hooks/use-create-section";
import { useFormDialogControls } from "../hooks/use-form-dialog";

/**
 * A form's action row. Inside a FormDialog it is the fixed footer (spec 022 FR-006): muted band, "Cancelar" then the
 * primary action on the right, 8 px apart, both 36 px; "Cancelar" asks before discarding a dirty form (D-3).
 * Transitional until the last CreateSection goes (T040): inside a CreateSection "Cancelar" clears and closes the section;
 * elsewhere pass `onCancel` to get the button.
 */
export function FormActions({ children, onCancel }: { readonly children: ReactNode; readonly onCancel?: () => void }): ReactElement {
  const { t } = useTranslation();
  const dialog = useFormDialogControls();
  const section = useCreateSectionControls();
  if (dialog !== null) {
    return (
      <div className="form-dialog-footer flex items-center justify-end gap-2 border-t border-transparent bg-muted px-6 py-4 group-data-[scroll-bottom=false]/form-dialog:border-border">
        <Button type="button" variant="outline" onClick={dialog.requestClose}>
          {t("formDialog.cancel")}
        </Button>
        {children}
      </div>
    );
  }
  const cancel = onCancel ?? section?.cancel;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {children}
      {cancel === undefined ? null : (
        <Button type="button" variant="outline" onClick={cancel}>
          {t("createSection.cancel")}
        </Button>
      )}
    </div>
  );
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
      onClick={(event) => {
        if (isBusy) event.preventDefault();
      }}
    >
      {isBusy ? (pendingLabel ?? t("formDialog.saving")) : children}
    </Button>
  );
}
