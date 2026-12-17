import { STACK_TYPES, productCreateSchema, type CustomerView, type ProductCreate } from "@agentlab/contracts/clients";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useCreateProduct } from "../api/clients";
import { FieldError } from "./field-error";
import { CustomerSelect } from "./customer-select";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";

interface ProductFormProps {
  readonly customers: readonly CustomerView[];
  /** The row's customer (spec 022 D-5): part of the defaults, so the form opens clean; focus starts on Identificador. */
  readonly defaultCustomerId?: string | undefined;
}

/** F2 "Nuevo producto" (spec 022 FR-020), opened from a client's row menu. */
export function ProductForm({ customers, defaultCustomerId = "" }: ProductFormProps): ReactElement {
  const { t } = useTranslation();
  const create = useCreateProduct();
  const ids = { customer: useId(), slug: useId(), name: useId(), stack: useId() };
  const defaults: ProductCreate = { customerId: defaultCustomerId, slug: "", displayName: "", stackType: "moodle5-portal" };
  const form = useForm<ProductCreate>({ resolver: zodResolver(productCreateSchema), defaultValues: defaults });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, { defaults });
  const autofocus = defaultCustomerId === "" ? {} : { "data-autofocus": "" };
  const { errors } = form.formState;
  return (
    <ModalForm aria-label={t("products.actions.create")} onSubmit={onSubmit}>
      <FormBody>
      <CustomerSelect id={ids.customer} customers={customers} registration={form.register("customerId")} />
      <FieldError message={errors.customerId?.message} />
      <Label htmlFor={ids.slug}>{t("clients.fields.slug")}</Label>
      <Input id={ids.slug} {...form.register("slug")} {...autofocus} />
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
      </FormBody>
      <FormActions>
        <SubmitButton>{t("products.actions.create")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
