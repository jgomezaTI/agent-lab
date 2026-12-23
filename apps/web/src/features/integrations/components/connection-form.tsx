import type { CustomerView } from "@agentlab/contracts/clients";
import { connectionCreateSchema, type ConnectionCreate } from "@agentlab/contracts/integrations";
import type { ProviderType, SecretView } from "@agentlab/contracts/vault";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { Input, NativeSelect } from "../../../shared/components/form-fields";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { useCreateConnection, useCustomerSecrets } from "../api/integrations";
import { Choices, CustomerField } from "./form-parts";

const DEFAULTS: ConnectionCreate = { customerId: "", siteUrl: "", apiCredentialRefId: "", webhookSecretRefId: "" };
const FIELDS = ["customerId", "siteUrl", "apiCredentialRefId", "webhookSecretRefId"] as const;

export function secretsOfType(secrets: readonly SecretView[], providerType: ProviderType): readonly SecretView[] {
  return secrets.filter((secret) => secret.providerType === providerType && secret.status === "active");
}

function secretChoices(secrets: readonly SecretView[], providerType: ProviderType): { id: string; label: string }[] {
  return secretsOfType(secrets, providerType).map((secret) => ({ id: secret.id, label: secret.name }));
}

/** F7 "Nueva conexión Jira" (spec 022 FR-024, spec 026 FR-008..015). */
export function ConnectionForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateConnection();
  const ids = { site: useId(), api: useId(), hook: useId() };
  const form = useForm<ConnectionCreate>({
    resolver: zodResolver(connectionCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: DEFAULTS,
  });
  const secrets = useCustomerSecrets(form.watch("customerId")).data?.items ?? [];
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, {
    defaults: DEFAULTS,
    fieldNames: FIELDS,
    translateFieldError: (err) => (err.path === "siteUrl" ? "validation.httpsUrl" : VALIDATION_KEYS.selectRequired.i18nKey),
  });
  const { errors } = form.formState;
  const customerError = resolveFieldError(t, errors.customerId, VALIDATION_KEYS.selectRequired.i18nKey);
  const siteError = resolveFieldError(t, errors.siteUrl, "validation.httpsUrl");
  const apiError = resolveFieldError(t, errors.apiCredentialRefId, VALIDATION_KEYS.selectRequired.i18nKey);
  const hookError = resolveFieldError(t, errors.webhookSecretRefId, VALIDATION_KEYS.selectRequired.i18nKey);
  return (
    <ModalForm aria-label={t("integrations.connections.create")} onSubmit={onSubmit}>
      <FormBody>
        <CustomerField customers={customers} field={form.register("customerId")} error={customerError} />
        <FieldShell id={ids.site} label={t("integrations.connections.siteUrl")} hint={t("integrations.hint.siteUrl")} error={siteError}>
          <Input {...fieldControlProps(ids.site, { hasHint: true, hasError: siteError !== undefined })} {...form.register("siteUrl")} />
        </FieldShell>
        <FieldShell id={ids.api} label={t("integrations.connections.apiCredential")} error={apiError}>
          <NativeSelect {...fieldControlProps(ids.api, { hasError: apiError !== undefined })} {...form.register("apiCredentialRefId")}>
            <Choices choices={secretChoices(secrets, "jira_api_token")} />
          </NativeSelect>
        </FieldShell>
        <FieldShell id={ids.hook} label={t("integrations.connections.webhookSecret")} error={hookError}>
          <NativeSelect {...fieldControlProps(ids.hook, { hasError: hookError !== undefined })} {...form.register("webhookSecretRefId")}>
            <Choices choices={secretChoices(secrets, "jira_webhook_secret")} />
          </NativeSelect>
        </FieldShell>
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("integrations.connections.create")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
