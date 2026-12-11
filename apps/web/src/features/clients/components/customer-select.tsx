import type { CustomerView } from "@agentlab/contracts/clients";
import type { ReactElement } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Label, NativeSelect } from "../../../shared/components/form-fields";

export interface CustomerSelectProps {
  readonly id: string;
  readonly customers: readonly CustomerView[];
  readonly registration: UseFormRegisterReturn;
}

export function CustomerSelect({ id, customers, registration }: CustomerSelectProps): ReactElement {
  const { t } = useTranslation();
  return (
    <>
      <Label htmlFor={id}>{t("repos.fields.customer")}</Label>
      <NativeSelect id={id} className="w-auto" {...registration}>
        <option value="">{t("common.select")}</option>
        {customers.map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.displayName}
          </option>
        ))}
      </NativeSelect>
    </>
  );
}
