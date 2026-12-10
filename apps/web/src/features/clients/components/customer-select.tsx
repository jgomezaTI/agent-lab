import type { CustomerView } from "@agentlab/contracts/clients";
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
      <label htmlFor={id}>{t("repos.fields.customer")}</label>
      <select id={id} className="rounded border px-2 py-1" {...registration}>
        <option value="">{t("common.select")}</option>
        {customers.map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.displayName}
          </option>
        ))}
      </select>
    </>
  );
}
