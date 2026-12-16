import { Button } from "@agentlab/ui/components/button";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCreateSectionControls } from "../hooks/use-create-section";

/**
 * A form's action row: the submit button, then "Cancelar" 8 px to its right, both 36 px (review B3).
 * Inside a `CreateSection` "Cancelar" clears and closes the section and the saved message follows on the
 * same row; elsewhere pass `onCancel` to get the button.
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
      {section === null ? null : (
        <p role="status" className="text-sm text-muted-foreground sm:ml-2">
          {section.isSaved ? t("createSection.saved") : ""}
        </p>
      )}
    </div>
  );
}
