import { useTranslation } from "react-i18next";
import { useId, type ReactElement } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { customerMcpConfigUpdateSchema, type CustomerMcpConfigUpdate, type CustomerView } from "@agentlab/contracts/clients";
import { Label, NativeSelect } from "../../../shared/components/form-fields";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { usePermission } from "../../auth/index";
import { useCustomerSecrets, useUpdateCustomerMcpConfig } from "../api/clients";
import { McpConfigFields, nullableText } from "./mcp-config-fields";

const FIELDS = [
  "mcpGithubOwner",
  "mcpTemplateRepo",
  "mcpProductionBranch",
  "mcpIntegrationBranch",
  "mcpSecretRefId",
] as const;

function defaultsFor(customer: CustomerView, canViewSecrets: boolean): CustomerMcpConfigUpdate {
  return {
    mcpGithubOwner: customer.mcpGithubOwner,
    mcpTemplateRepo: customer.mcpTemplateRepo,
    mcpProductionBranch: customer.mcpProductionBranch,
    mcpIntegrationBranch: customer.mcpIntegrationBranch,
    ...(canViewSecrets ? { mcpSecretRefId: customer.mcpSecretRefId } : {}),
  };
}

function SecretSelector({
  id,
  customerId,
  canViewSecrets,
  registration,
  error,
}: {
  readonly id: string;
  readonly customerId: string;
  readonly canViewSecrets: boolean;
  readonly registration: ReturnType<ReturnType<typeof useForm<CustomerMcpConfigUpdate>>["register"]>;
  readonly error: string | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const secrets = useCustomerSecrets(customerId, canViewSecrets);
  const eligible = (secrets.data?.items ?? []).filter(
    (secret) => secret.providerType === "github_pat" && secret.allowedHost === "github.com",
  );
  const isEmptyList = eligible.length === 0 && !secrets.isPending;
  if (!canViewSecrets) {
    return (
      <div className="space-y-1">
        <Label htmlFor={id}>{t("clients.mcpConfig.fields.secretRef")}</Label>
        <p id={`${id}-hint`} className="text-[13px] text-muted-foreground">{t("clients.mcpConfig.fields.secretPermissionRequired")}</p>
      </div>
    );
  }
  const hint = isEmptyList ? t("clients.mcpConfig.fields.noEligibleSecrets") : undefined;
  return (
    <FieldShell id={id} label={t("clients.mcpConfig.fields.secretRef")} hint={hint} error={error}>
      <NativeSelect {...fieldControlProps(id, { hasHint: hint !== undefined, hasError: error !== undefined })} {...registration}>
        <option value="">{t("clients.mcpConfig.fields.noSecret")}</option>
        {eligible.map((secret) => (
          <option key={secret.id} value={secret.id}>{secret.name}</option>
        ))}
      </NativeSelect>
    </FieldShell>
  );
}

/** Organization MCP defaults configuration modal (spec 024 FR-003, spec 026 FieldShell). */
export function CustomerMcpConfigForm({ customer }: { readonly customer: CustomerView }): ReactElement {
  const { t } = useTranslation();
  const canViewSecrets = usePermission("secretos:ver");
  const update = useUpdateCustomerMcpConfig(customer.id);
  const secretId = useId();
  const defaults = defaultsFor(customer, canViewSecrets);
  const form = useForm<CustomerMcpConfigUpdate, unknown, CustomerMcpConfigUpdate>({
    resolver: zodResolver(customerMcpConfigUpdateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: defaults,
  });
  useFormDialogBinding(form);
  const submit = async (values: CustomerMcpConfigUpdate): Promise<CustomerView> => {
    const payload: CustomerMcpConfigUpdate = canViewSecrets
      ? values
      : {
          mcpGithubOwner: values.mcpGithubOwner,
          mcpTemplateRepo: values.mcpTemplateRepo,
          mcpProductionBranch: values.mcpProductionBranch,
          mcpIntegrationBranch: values.mcpIntegrationBranch,
        };
    return update.mutateAsync(payload);
  };
  const onSubmit = useModalSubmit(form, submit, { defaults, fieldNames: FIELDS });
  const { errors } = form.formState;
  const secretError = resolveFieldError(t, errors.mcpSecretRefId, VALIDATION_KEYS.selectRequired.i18nKey);
  return (
    <ModalForm aria-label={t("clients.mcpConfig.save")} onSubmit={onSubmit}>
      <FormBody>
        <McpConfigFields register={form.register} errors={errors} />
        <SecretSelector
          id={secretId}
          customerId={customer.id}
          canViewSecrets={canViewSecrets}
          registration={form.register("mcpSecretRefId", { setValueAs: nullableText })}
          error={secretError}
        />
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("clients.mcpConfig.save")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
