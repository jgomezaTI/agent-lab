import type { FieldValues, UseFormReturn } from "react-hook-form";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";

/** Submit handler: saves, then resets to the defaults, or flags a root error the form shows and raises the danger toast (spec 021 FR-022). */
export function createSubmit<TInput extends FieldValues, TOutput>(
  form: UseFormReturn<TInput, unknown, TOutput>,
  save: (values: TOutput) => Promise<unknown>,
  { defaults, announce, failed }: { readonly defaults: TInput; readonly announce: () => void; readonly failed: (error: unknown) => void },
): ReturnType<UseFormReturn<TInput, unknown, TOutput>["handleSubmit"]> {
  const onSaved = (): void => {
    form.reset(defaults);
    announce();
  };
  const onFailed = (error: unknown): void => {
    form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
    failed(error);
  };
  return form.handleSubmit((values) => save(values).then(onSaved, onFailed));
}
