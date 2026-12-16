import type { BaseSyntheticEvent } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { useAnnounceCreated } from "../../../shared/hooks/use-create-section";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";

/** Submit handler for create forms: reset on success, show the generic save error and a danger toast otherwise (spec 021 FR-022). */
export function useCreateSubmit<T extends FieldValues>(
  form: UseFormReturn<T>,
  save: (values: T) => Promise<unknown>,
): (event?: BaseSyntheticEvent) => Promise<void> {
  const announce = useAnnounceCreated();
  const failed = useFailureToast();
  return form.handleSubmit(async (values) => {
    await save(values)
      .then(() => {
        form.reset();
        announce();
      })
      .catch((error: unknown) => {
        form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
        failed(error);
      });
  });
}
