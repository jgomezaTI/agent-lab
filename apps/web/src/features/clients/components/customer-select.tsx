import type { CustomerView } from "@agentlab/contracts/clients";
import type { ReactElement } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { NativeSelect } from "../../../shared/components/form-fields";

export interface CustomerSelectProps {
  readonly id: string;
  readonly customers: readonly CustomerView[];
  readonly registration: UseFormRegisterReturn;
  readonly error?: string | undefined;
}

export function CustomerSelect({ id, customers, registration, error }: CustomerSelectProps): ReactElement {
  const { t } = useTranslation();
  return (
    <FieldShell id={id} label={t("repos.fields.customer")} error={error}>
      <NativeSelect {...fieldControlProps(id, { hasError: error !== undefined })} {...registration}>
        <option value="">{t("common.select")}</option>
        {customers.map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.displayName}
          </option>
        ))}
      </NativeSelect>
    </FieldShell>
  );
}
