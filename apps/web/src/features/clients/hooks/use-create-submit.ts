import type { BaseSyntheticEvent } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { useAnnounceCreated } from "../../../shared/hooks/use-create-section";

/** Submit handler for create forms: reset on success, show the generic save error otherwise. */
export function useCreateSubmit<T extends FieldValues>(
  form: UseFormReturn<T>,
  save: (values: T) => Promise<unknown>,
): (event?: BaseSyntheticEvent) => Promise<void> {
  const announce = useAnnounceCreated();
  return form.handleSubmit(async (values) => {
    await save(values)
      .then(() => {
        form.reset();
        announce();
      })
      .catch(() => {
        form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
      });
  });
}
