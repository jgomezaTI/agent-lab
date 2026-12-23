import type { CustomerView, RepositoryCreate, RepositoryCreateInput } from "@agentlab/contracts/clients";
import { useId, type ReactElement } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useProducts } from "../api/clients";
import { CustomerSelect } from "./customer-select";
import { FieldError } from "./field-error";
import { Label, NativeSelect } from "../../../shared/components/form-fields";

export interface CustomerProductSelectsProps {
  readonly form: UseFormReturn<RepositoryCreateInput, unknown, RepositoryCreate>;
  readonly customers: readonly CustomerView[];
  readonly onCustomerChange?: ((customerId: string) => void) | undefined;
}

/** Product options follow the selected customer (server-side list filtered by customerId). */
export function CustomerProductSelects({ form, customers, onCustomerChange }: CustomerProductSelectsProps): ReactElement {
  const { t } = useTranslation();
  const ids = { customer: useId(), product: useId() };
  const customerId = form.watch("customerId");
  const products = useProducts(customerId);
  const { errors } = form.formState;
  const customerReg = form.register("customerId", {
    onChange: (event: { target: { value: string } }) => {
      onCustomerChange?.(event.target.value);
    },
  });
  return (
    <>
      <CustomerSelect id={ids.customer} customers={customers} registration={customerReg} />
      <FieldError id={`${ids.customer}-err`} message={errors.customerId?.message} />
      <Label htmlFor={ids.product}>{t("repos.fields.product")}</Label>
      <NativeSelect
        id={ids.product}
        aria-invalid={errors.productId !== undefined}
        aria-describedby={errors.productId ? `${ids.product}-err` : undefined}
        {...form.register("productId")}
      >
        <option value="">{t("common.select")}</option>
        {(products.data?.items ?? []).map((product) => (
          <option key={product.id} value={product.id}>
            {product.displayName}
          </option>
        ))}
      </NativeSelect>
      <FieldError id={`${ids.product}-err`} message={errors.productId?.message} />
    </>
  );
}
