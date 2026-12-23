import type { CustomerView } from "@agentlab/contracts/clients";
import { PROVIDER_TYPES, secretCreateSchema, type SecretCreate } from "@agentlab/contracts/vault";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { Input, NativeSelect } from "../../../shared/components/form-fields";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { useCreateSecret } from "../api/vault";
import { PROVIDER_LABELS } from "./labels";

const FIELDS = ["customerId", "name", "providerType", "allowedHost", "value"] as const;

function translateSecretFieldError(path: string): string {
  if (path === "customerId") return VALIDATION_KEYS.selectRequired.i18nKey;
  if (path === "name") return "validation.secretName";
  if (path === "allowedHost") return "validation.allowedHost";
  if (path === "value") return "validation.secretValue";
  return "validation.required";
}

function SecretCustomerField({
  id,
  customers,
  field,
  error,
}: {
  readonly id: string;
  readonly customers: readonly CustomerView[];
  readonly field: ReturnType<UseFormReturn<SecretCreate>["register"]>;
  readonly error: string | undefined;
}): ReactElement {
  const { t } = useTranslation();
  return (
      <FieldShell id={id} label={t("repos.fields.customer")} error={error}>
        <NativeSelect {...fieldControlProps(id, { hasError: error !== undefined })} {...field}>
          <option value="">{t("common.select")}</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.displayName}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
  );
}

/** F4 "Nuevo secreto" (spec 022 FR-022, spec 026 FR-008..015). */
export function SecretForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateSecret();
  const ids = { customer: useId(), name: useId(), provider: useId(), host: useId(), value: useId() };
  const defaults: SecretCreate = { customerId: "", name: "", providerType: "github_pat", value: "" };
  const form = useForm<SecretCreate>({
    resolver: zodResolver(secretCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true, defaultValues: defaults,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, { defaults, fieldNames: FIELDS, translateFieldError: (err) => translateSecretFieldError(err.path) });
  const { errors } = form.formState;
  const customerError = resolveFieldError(t, errors.customerId, VALIDATION_KEYS.selectRequired.i18nKey);
  const nameError = resolveFieldError(t, errors.name, "validation.secretName");
  const hostError = resolveFieldError(t, errors.allowedHost, "validation.allowedHost");
  const valueError = resolveFieldError(t, errors.value, "validation.secretValue");
  return (
    <ModalForm aria-label={t("vault.actions.create")} onSubmit={onSubmit}>
      <FormBody>
        <SecretCustomerField id={ids.customer} customers={customers} field={form.register("customerId")} error={customerError} />
        <FieldShell id={ids.name} label={t("vault.fields.name")} hint={t("vault.hint.name")} error={nameError}>
          <Input {...fieldControlProps(ids.name, { hasHint: true, hasError: nameError !== undefined })} {...form.register("name")} />
        </FieldShell>
        <FieldShell id={ids.provider} label={t("vault.fields.provider")}>
          <NativeSelect id={ids.provider} {...form.register("providerType")}>
            {PROVIDER_TYPES.map((provider) => (
              <option key={provider} value={provider}>
                {t(PROVIDER_LABELS[provider].i18nKey)}
              </option>
            ))}
          </NativeSelect>
        </FieldShell>
        <FieldShell id={ids.host} label={t("vault.fields.allowedHost")} hint={t("vault.hint.allowedHost")} error={hostError}>
          <Input
            {...fieldControlProps(ids.host, { hasHint: true, hasError: hostError !== undefined })}
            {...form.register("allowedHost", { setValueAs: (value: string) => (value === "" ? undefined : value) })}
          />
        </FieldShell>
        <FieldShell id={ids.value} label={t("vault.fields.value")} error={valueError}>
          <Input
            type="password"
            autoComplete="off"
            {...fieldControlProps(ids.value, { hasError: valueError !== undefined })}
            {...form.register("value")}
          />
        </FieldShell>
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("vault.actions.create")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
