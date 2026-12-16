import { STACK_TYPES, productCreateSchema, type CustomerView, type ProductCreate } from "@agentlab/contracts/clients";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useCreateProduct } from "../api/clients";
import { FieldError } from "./field-error";
import { useCreateSubmit } from "../hooks/use-create-submit";
import { CustomerSelect } from "./customer-select";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { FormActions } from "../../../shared/components/form-actions";

export function ProductForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateProduct();
  const ids = { customer: useId(), slug: useId(), name: useId(), stack: useId() };
  const form = useForm<ProductCreate>({
    resolver: zodResolver(productCreateSchema),
    defaultValues: { customerId: "", slug: "", displayName: "", stackType: "moodle5-portal" },
  });
  const onSubmit = useCreateSubmit(form, create.mutateAsync);
  const { errors } = form.formState;
  return (
    <form aria-label={t("products.actions.create")} className="form-stack" onSubmit={(event) => void onSubmit(event)} noValidate>
      <CustomerSelect id={ids.customer} customers={customers} registration={form.register("customerId")} />
      <FieldError message={errors.customerId?.message} />
      <Label htmlFor={ids.slug}>{t("clients.fields.slug")}</Label>
      <Input id={ids.slug} {...form.register("slug")} />
      <FieldError message={errors.slug?.message} />
      <Label htmlFor={ids.name}>{t("clients.fields.displayName")}</Label>
      <Input id={ids.name} {...form.register("displayName")} />
      <Label htmlFor={ids.stack}>{t("products.fields.stackType")}</Label>
      <NativeSelect id={ids.stack} {...form.register("stackType")}>
        {STACK_TYPES.map((stack) => (
          <option key={stack} value={stack}>
            {stack}
          </option>
        ))}
      </NativeSelect>
      <FieldError message={errors.root?.message} />
      <FormActions>
        <Button type="submit">{t("products.actions.create")}</Button>
      </FormActions>
    </form>
  );
}
