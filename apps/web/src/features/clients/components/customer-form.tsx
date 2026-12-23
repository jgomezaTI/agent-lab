import { customerCreateSchema, type CustomerCreate } from "@agentlab/contracts/clients";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { Input } from "../../../shared/components/form-fields";
import { resolveFieldError } from "../../../shared/i18n/field-validation";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useCreateCustomer } from "../api/clients";

const DEFAULTS: CustomerCreate = { slug: "", displayName: "" };
const FIELDS = ["slug", "displayName"] as const;

/** F1 "Nuevo cliente" (spec 022 FR-019, spec 026 FR-008..015). */
export function CustomerForm(): ReactElement {
  const { t } = useTranslation();
  const create = useCreateCustomer();
  const slugId = useId();
  const nameId = useId();
  const form = useForm<CustomerCreate>({
    resolver: zodResolver(customerCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: DEFAULTS,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, {
    defaults: DEFAULTS,
    fieldNames: FIELDS,
    translateFieldError: (err) => (err.path === "slug" ? "validation.slug" : "validation.displayName"),
  });
  const { errors } = form.formState;
  const slugError = resolveFieldError(t, errors.slug, "validation.slug");
  const nameError = resolveFieldError(t, errors.displayName, "validation.displayName");
  return (
    <ModalForm aria-label={t("clients.actions.create")} onSubmit={onSubmit}>
      <FormBody>
        <FieldShell id={slugId} label={t("clients.fields.slug")} hint={t("clients.hint.slug")} error={slugError}>
          <Input {...fieldControlProps(slugId, { hasHint: true, hasError: slugError !== undefined })} {...form.register("slug")} />
        </FieldShell>
        <FieldShell id={nameId} label={t("clients.fields.displayName")} error={nameError}>
          <Input {...fieldControlProps(nameId, { hasError: nameError !== undefined })} {...form.register("displayName")} />
        </FieldShell>
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("clients.actions.create")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
