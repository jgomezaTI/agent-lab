import type { CustomerView } from "@agentlab/contracts/clients";
import { Label } from "@agentlab/ui/components/label";
import { NativeSelect } from "@agentlab/ui/components/native-select";
import type { ReactElement } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";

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
