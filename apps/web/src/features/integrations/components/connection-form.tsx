import type { CustomerView } from "@agentlab/contracts/clients";
import { connectionCreateSchema, type ConnectionCreate } from "@agentlab/contracts/integrations";
import type { ProviderType, SecretView } from "@agentlab/contracts/vault";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { useCreateConnection, useCustomerSecrets } from "../api/integrations";

const FIELD = "w-auto";
const PLACEHOLDER = "common.select";

const DEFAULTS: ConnectionCreate = { customerId: "", siteUrl: "", apiCredentialRefId: "", webhookSecretRefId: "" };

export function secretsOfType(secrets: readonly SecretView[], providerType: ProviderType): readonly SecretView[] {
  return secrets.filter((secret) => secret.providerType === providerType && secret.status === "active");
}

/** Only secret references are sent: the Jira token and webhook secret values stay in the vault. */
export function ConnectionForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateConnection();
  const ids = { customer: useId(), site: useId(), api: useId(), hook: useId() };
  const form = useForm<ConnectionCreate>({ resolver: zodResolver(connectionCreateSchema), defaultValues: DEFAULTS });
  const customerId = form.watch("customerId");
  const secrets = useCustomerSecrets(customerId).data?.items ?? [];
  const onSubmit = form.handleSubmit(async (values) => {
    await create
      .mutateAsync(values)
      .then(() => {
        form.reset(DEFAULTS);
      })
      .catch(() => {
        form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
      });
  });
  const { errors } = form.formState;
  const hasFieldError = Object.keys(errors).some((key) => key !== "root");
  const secretOptions = (providerType: ProviderType): ReactElement[] =>
    secretsOfType(secrets, providerType).map((secret) => (
      <option key={secret.id} value={secret.id}>
        {secret.name}
      </option>
    ));
  return (
    <form aria-label={t("integrations.connections.create")} className="grid max-w-xl grid-cols-2 gap-2" onSubmit={(event) => void onSubmit(event)} noValidate>
      <Label htmlFor={ids.customer}>{t("integrations.fields.customer")}</Label>
      <NativeSelect id={ids.customer} className={FIELD} {...form.register("customerId")}>
        <option value="">{t(PLACEHOLDER)}</option>
        {customers.map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.displayName}
          </option>
        ))}
      </NativeSelect>
      <Label htmlFor={ids.site}>{t("integrations.fields.siteUrl")}</Label>
      <Input id={ids.site} className={FIELD} {...form.register("siteUrl")} />
      <Label htmlFor={ids.api}>{t("integrations.fields.apiCredential")}</Label>
      <NativeSelect id={ids.api} className={FIELD} {...form.register("apiCredentialRefId")}>
        <option value="">{t(PLACEHOLDER)}</option>
        {secretOptions("jira_api_token")}
      </NativeSelect>
      <Label htmlFor={ids.hook}>{t("integrations.fields.webhookSecret")}</Label>
      <NativeSelect id={ids.hook} className={FIELD} {...form.register("webhookSecretRefId")}>
        <option value="">{t(PLACEHOLDER)}</option>
        {secretOptions("jira_webhook_secret")}
      </NativeSelect>
      {hasFieldError ? <p role="alert">{t("form.invalid")}</p> : null}
      {errors.root?.message !== undefined ? <p role="alert">{t(errors.root.message)}</p> : null}
      <Button type="submit" className="col-span-2">
        {t("integrations.connections.create")}
      </Button>
    </form>
  );
}
