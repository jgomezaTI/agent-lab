import type { CustomerView } from "@agentlab/contracts/clients";
import { useId, type ReactElement } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { NativeSelect } from "../../../shared/components/form-fields";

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

/** Customer picker shared by both integration forms (FieldShell + select over loaded customers). */
export function CustomerField({
  customers,
  field,
  error,
}: {
  readonly customers: readonly CustomerView[];
  readonly field: UseFormRegisterReturn;
  readonly error?: string | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const id = useId();
  return (
    <FieldShell id={id} label={t("integrations.fields.customer")} error={error}>
      <NativeSelect {...fieldControlProps(id, { hasError: error !== undefined })} {...field}>
        <Choices choices={customers.map((customer) => ({ id: customer.id, label: customer.displayName }))} />
      </NativeSelect>
    </FieldShell>
  );
}
