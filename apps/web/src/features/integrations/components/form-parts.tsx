import type { CustomerView } from "@agentlab/contracts/clients";
import type { FieldErrors, FieldValues, UseFormRegisterReturn } from "react-hook-form";
import { useId } from "react";
import { Label, NativeSelect } from "../../../shared/components/form-fields";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface Choice {
  readonly id: string;
  readonly label: string;
}

/** A "select an option" placeholder plus one option per choice. */
export function Choices({ choices }: { readonly choices: readonly Choice[] }): ReactElement {
  const { t } = useTranslation();
  return (
    <>
      <option value="">{t("common.select")}</option>
      {choices.map((choice) => (
        <option key={choice.id} value={choice.id}>
          {choice.label}
        </option>
      ))}
    </>
  );
}

/** Field errors as one generic alert; a failed save as its own alert. */
export function FormAlerts<T extends FieldValues>({ errors }: { readonly errors: FieldErrors<T> }): ReactElement {
  const { t } = useTranslation();
  const hasFieldError = Object.keys(errors).some((key) => key !== "root");
  const rootMessage = errors.root?.message;
  return (
    <>
      {hasFieldError ? <p role="alert">{t("form.invalid")}</p> : null}
      {rootMessage === undefined ? null : <p role="alert">{t(rootMessage)}</p>}
    </>
  );
}

/** Customer picker shared by both integration forms (label + select over the loaded customers). */
export function CustomerField({ customers, field }: { readonly customers: readonly CustomerView[]; readonly field: UseFormRegisterReturn }): ReactElement {
  const { t } = useTranslation();
  const id = useId();
  return (
    <>
      <Label htmlFor={id}>{t("integrations.fields.customer")}</Label>
      <NativeSelect id={id} className="w-auto" {...field}>
        <Choices choices={customers.map((customer) => ({ id: customer.id, label: customer.displayName }))} />
      </NativeSelect>
    </>
  );
}
