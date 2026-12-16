import type { CustomerView } from "@agentlab/contracts/clients";
import { connectionCreateSchema, type ConnectionCreate } from "@agentlab/contracts/integrations";
import type { ProviderType, SecretView } from "@agentlab/contracts/vault";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { useCreateConnection, useCustomerSecrets } from "../api/integrations";
import { createSubmit } from "../hooks/create-submit";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { Choices, CustomerField, FormAlerts } from "./form-parts";
import { useAnnounceCreated } from "../../../shared/hooks/use-create-section";
import { FormActions } from "../../../shared/components/form-actions";

const DEFAULTS: ConnectionCreate = { customerId: "", siteUrl: "", apiCredentialRefId: "", webhookSecretRefId: "" };

export function secretsOfType(secrets: readonly SecretView[], providerType: ProviderType): readonly SecretView[] {
  return secrets.filter((secret) => secret.providerType === providerType && secret.status === "active");
}

function secretChoices(secrets: readonly SecretView[], providerType: ProviderType): { id: string; label: string }[] {
  return secretsOfType(secrets, providerType).map((secret) => ({ id: secret.id, label: secret.name }));
}

/** Only secret references are sent: the Jira token and webhook secret values stay in the vault. */
export function ConnectionForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateConnection();
  const ids = { site: useId(), api: useId(), hook: useId() };
  const form = useForm<ConnectionCreate>({ resolver: zodResolver(connectionCreateSchema), defaultValues: DEFAULTS });
  const secrets = useCustomerSecrets(form.watch("customerId")).data?.items ?? [];
  const onSubmit = createSubmit(form, (values) => create.mutateAsync(values), { defaults: DEFAULTS, announce: useAnnounceCreated(), failed: useFailureToast() });
  return (
    <form aria-label={t("integrations.connections.create")} className="form-stack" onSubmit={(event) => void onSubmit(event)} noValidate>
      <CustomerField customers={customers} field={form.register("customerId")} />
      <Label htmlFor={ids.site}>{t("integrations.connections.siteUrl")}</Label>
      <Input id={ids.site} {...form.register("siteUrl")} />
      <Label htmlFor={ids.api}>{t("integrations.connections.apiCredential")}</Label>
      <NativeSelect id={ids.api} {...form.register("apiCredentialRefId")}>
        <Choices choices={secretChoices(secrets, "jira_api_token")} />
      </NativeSelect>
      <Label htmlFor={ids.hook}>{t("integrations.connections.webhookSecret")}</Label>
      <NativeSelect id={ids.hook} {...form.register("webhookSecretRefId")}>
        <Choices choices={secretChoices(secrets, "jira_webhook_secret")} />
      </NativeSelect>
      <FormAlerts errors={form.formState.errors} />
      <FormActions>
        <Button type="submit">
          {t("integrations.connections.create")}
        </Button>
      </FormActions>
    </form>
  );
}
