import type { CustomerView, RepositoryCreate, RepositoryCreateInput } from "@agentlab/contracts/clients";
import { useId, type ReactElement } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { NativeSelect } from "../../../shared/components/form-fields";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { useProducts } from "../api/clients";
import { CustomerSelect } from "./customer-select";

export function CustomerProductSelects({
  form,
  customers,
  onCustomerChange,
}: {
  readonly form: UseFormReturn<RepositoryCreateInput, unknown, RepositoryCreate>;
  readonly customers: readonly CustomerView[];
  readonly onCustomerChange?: ((customerId: string) => void) | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const ids = { customer: useId(), product: useId() };
  const customerId = form.watch("customerId");
  const products = useProducts(customerId);
  const { errors } = form.formState;
  const customerError = resolveFieldError(t, errors.customerId, VALIDATION_KEYS.selectRequired.i18nKey);
  const productError = resolveFieldError(t, errors.productId, VALIDATION_KEYS.selectRequired.i18nKey);
  const customerRegistration = form.register("customerId", {
    onChange: (event: { target: { value: string } }) => {
      if (onCustomerChange !== undefined) {
        onCustomerChange(event.target.value);
      } else {
        form.setValue("productId", "");
        form.setValue("secretRefId", null);
      }
    },
  });
  return (
    <>
      <CustomerSelect id={ids.customer} customers={customers} registration={customerRegistration} error={customerError} />
      <FieldShell id={ids.product} label={t("repos.fields.product")} error={productError}>
        <NativeSelect {...fieldControlProps(ids.product, { hasError: productError !== undefined })} {...form.register("productId")}>
          <option value="">{t("common.select")}</option>
          {(products.data?.items ?? []).map((product) => (
            <option key={product.id} value={product.id}>
              {product.displayName}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
    </>
  );
}
