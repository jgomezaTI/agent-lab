import type { FieldValues, UseFormReturn } from "react-hook-form";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";

/** Submit handler: saves, then resets to the defaults, or flags a root error the form shows. */
export function createSubmit<TInput extends FieldValues, TOutput>(
  form: UseFormReturn<TInput, unknown, TOutput>,
  save: (values: TOutput) => Promise<unknown>,
  { defaults, announce }: { readonly defaults: TInput; readonly announce: () => void },
): ReturnType<UseFormReturn<TInput, unknown, TOutput>["handleSubmit"]> {
  const onSaved = (): void => {
    form.reset(defaults);
    announce();
  };
  const onFailed = (): void => { form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey }); };
  return form.handleSubmit((values) => save(values).then(onSaved, onFailed));
}
