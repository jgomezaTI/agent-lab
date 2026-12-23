import { STACK_TYPES, productCreateSchema, type CustomerView, type ProductCreate } from "@agentlab/contracts/clients";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { Input, NativeSelect } from "../../../shared/components/form-fields";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useCreateProduct } from "../api/clients";
import { CustomerSelect } from "./customer-select";

const FIELDS = ["customerId", "slug", "displayName", "stackType"] as const;

interface ProductFormProps {
  readonly customers: readonly CustomerView[];
  readonly defaultCustomerId?: string | undefined;
}

/** F2 "Nuevo producto" (spec 022 FR-020, spec 026 FR-008..015). */
export function ProductForm({ customers, defaultCustomerId = "" }: ProductFormProps): ReactElement {
  const { t } = useTranslation();
  const create = useCreateProduct();
  const ids = { customer: useId(), slug: useId(), name: useId(), stack: useId() };
  const defaults: ProductCreate = { customerId: defaultCustomerId, slug: "", displayName: "", stackType: "moodle5-portal" };
  const form = useForm<ProductCreate>({
    resolver: zodResolver(productCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: defaults,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, {
    defaults,
    fieldNames: FIELDS,
    translateFieldError: (err) => {
      if (err.path === "customerId") return VALIDATION_KEYS.selectRequired.i18nKey;
      if (err.path === "slug") return "validation.slug";
      return "validation.displayName";
    },
  });
  const autofocus = defaultCustomerId === "" ? {} : { "data-autofocus": "" };
  const { errors } = form.formState;
  const customerError = resolveFieldError(t, errors.customerId, VALIDATION_KEYS.selectRequired.i18nKey);
  const slugError = resolveFieldError(t, errors.slug, "validation.slug");
  const nameError = resolveFieldError(t, errors.displayName, "validation.displayName");
  return (
    <ModalForm aria-label={t("products.actions.create")} onSubmit={onSubmit}>
      <FormBody>
        <CustomerSelect id={ids.customer} customers={customers} registration={form.register("customerId")} error={customerError} />
        <FieldShell id={ids.slug} label={t("clients.fields.slug")} hint={t("clients.hint.slug")} error={slugError}>
          <Input {...fieldControlProps(ids.slug, { hasHint: true, hasError: slugError !== undefined })} {...form.register("slug")} {...autofocus} />
        </FieldShell>
        <FieldShell id={ids.name} label={t("clients.fields.displayName")} error={nameError}>
          <Input {...fieldControlProps(ids.name, { hasError: nameError !== undefined })} {...form.register("displayName")} />
        </FieldShell>
        <FieldShell id={ids.stack} label={t("products.fields.stackType")}>
          <NativeSelect id={ids.stack} {...form.register("stackType")}>
            {STACK_TYPES.map((stack) => (
              <option key={stack} value={stack}>
                {stack}
              </option>
            ))}
          </NativeSelect>
        </FieldShell>
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("products.actions.create")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
