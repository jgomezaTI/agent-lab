import { customerMcpConfigUpdateSchema, type CustomerMcpConfigUpdate, type CustomerView } from "@agentlab/contracts/clients";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../auth/index";
import { useCustomerSecrets, useUpdateCustomerMcpConfig } from "../api/clients";
import { errMsg, fieldAriaProps, FieldError } from "./field-error";
import { McpConfigFields, nullableText } from "./mcp-config-fields";
import { Label, NativeSelect } from "../../../shared/components/form-fields";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";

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
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const isEmptyList = eligible.length === 0 && !secrets.isPending;
  if (!canViewSecrets) {
    return (
      <>
        <Label htmlFor={id}>{t("clients.mcpConfig.fields.secretRef")}</Label>
        <p id={hintId} className="text-[13px] text-muted-foreground">{t("clients.mcpConfig.fields.secretPermissionRequired")}</p>
      </>
    );
  }
  return (
    <>
      <Label htmlFor={id}>{t("clients.mcpConfig.fields.secretRef")}</Label>
      <NativeSelect id={id} {...fieldAriaProps(id, error, isEmptyList ? hintId : undefined)} {...registration}>
        <option value="">{t("clients.mcpConfig.fields.noSecret")}</option>
        {eligible.map((secret) => (
          <option key={secret.id} value={secret.id}>{secret.name}</option>
        ))}
      </NativeSelect>
      {isEmptyList ? (
        <p id={hintId} className="text-[13px] text-muted-foreground">{t("clients.mcpConfig.fields.noEligibleSecrets")}</p>
      ) : null}
      <FieldError id={errId} message={error} />
    </>
  );
}

/** Organization MCP defaults configuration modal (spec 024 FR-003). */
export function CustomerMcpConfigForm({ customer }: { readonly customer: CustomerView }): ReactElement {
  const { t } = useTranslation();
  const canViewSecrets = usePermission("secretos:ver");
  const update = useUpdateCustomerMcpConfig(customer.id);
  const secretId = useId();
  const defaults = defaultsFor(customer, canViewSecrets);
  const form = useForm<CustomerMcpConfigUpdate, unknown, CustomerMcpConfigUpdate>({
    resolver: zodResolver(customerMcpConfigUpdateSchema),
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
  const onSubmit = useModalSubmit(form, submit, { defaults });
  const { errors } = form.formState;
  return (
    <ModalForm aria-label={t("clients.mcpConfig.save")} onSubmit={onSubmit}>
      <FormBody>
        <McpConfigFields register={form.register} errors={errors} />
        <SecretSelector
          id={secretId}
          customerId={customer.id}
          canViewSecrets={canViewSecrets}
          registration={form.register("mcpSecretRefId", { setValueAs: nullableText })}
          error={errMsg(errors, "mcpSecretRefId")}
        />
        <FieldError message={errMsg(errors, "root")} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("clients.mcpConfig.save")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
