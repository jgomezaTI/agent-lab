import type { CustomerView, RepositoryCreate, RepositoryCreateInput } from "@agentlab/contracts/clients";
import { Label } from "@agentlab/ui/components/label";
import { NativeSelect } from "@agentlab/ui/components/native-select";
import { useId, type ReactElement } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useProducts } from "../api/clients";
import { CustomerSelect } from "./customer-select";

export interface CustomerProductSelectsProps {
  readonly form: UseFormReturn<RepositoryCreateInput, unknown, RepositoryCreate>;
  readonly customers: readonly CustomerView[];
}

/** Product options follow the selected customer (server-side list filtered by customerId). */
export function CustomerProductSelects({ form, customers }: CustomerProductSelectsProps): ReactElement {
  const { t } = useTranslation();
  const ids = { customer: useId(), product: useId() };
  const products = useProducts(form.watch("customerId"));
  return (
    <>
      <CustomerSelect id={ids.customer} customers={customers} registration={form.register("customerId")} />
      <Label htmlFor={ids.product}>{t("repos.fields.product")}</Label>
      <NativeSelect id={ids.product} className="w-auto" {...form.register("productId")}>
        <option value="">{t("common.select")}</option>
        {(products.data?.items ?? []).map((product) => (
          <option key={product.id} value={product.id}>
            {product.displayName}
          </option>
        ))}
      </NativeSelect>
    </>
  );
}
