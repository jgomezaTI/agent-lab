import { Button } from "@agentlab/ui/components/button";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCreateSectionControls } from "../hooks/use-create-section";

/**
 * A form's action row: the submit button, then "Cancelar" 8 px to its right, both 36 px (review B3).
 * Inside a CreateSection "Cancelar" clears and closes the section (the save is announced by a toast, spec 021
 * FR-022); elsewhere pass `onCancel` to get the button.
 */
export function FormActions({ children, onCancel }: { readonly children: ReactNode; readonly onCancel?: () => void }): ReactElement {
  const { t } = useTranslation();
  const section = useCreateSectionControls();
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
