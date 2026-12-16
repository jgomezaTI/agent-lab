import type { BaseSyntheticEvent } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { problemKey } from "../../../shared/components/problem-message";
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
        form.setError("root", { message: problemKey(error) });
        failed(error);
      });
  });
}
