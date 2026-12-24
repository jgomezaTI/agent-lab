import { isSafeGitUrl, type CustomerView, type ProductView } from "@agentlab/contracts/clients";
import { mcpProvisionRequestSchema, suggestMcpRepoName, TEMPLATE_MODES, type McpProvisionRequest, type McpProvisionRequestInput } from "@agentlab/contracts/mcp-provisioning";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../auth/index";
import { ApiError } from "../../../shared/api/http";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { Input, NativeSelect } from "../../../shared/components/form-fields";
import { problemKey } from "../../../shared/components/problem-message";
import { useCustomerSecrets } from "../api/clients";
import { filterGithubPatSecrets, useProvisionMcpRepository } from "../api/mcp-provisioning";

const FIELDS = ["githubOwner", "repoName", "templateMode", "templateRepo", "productionBranch", "integrationBranch", "secretRefId"] as const;

const HANDOFF_META_KEY: Readonly<Record<string, string>> = {
  github_repo_already_exists: "existingGitUrl",
  remote_init_failed: "remoteRepoUrl",
  provisioning_timeout: "remoteRepoUrl",
};

/** B8: the sweep closed the job after GitHub created the repository, which was never registered in AgentLab. */
const TIMEOUT_REMOTE_CREATED = { i18nKey: "mcpProvisioning.errors.timeoutRemoteCreated" } as const;

function alertMessageKey(messageKey: string, error: unknown, handoffUrl: string | null): string {
  const code = error instanceof ApiError ? error.problem?.errors?.[0]?.code : undefined;
  return code === "provisioning_timeout" && handoffUrl !== null ? TIMEOUT_REMOTE_CREATED.i18nKey : messageKey;
}

const FIELD_ERROR_KEY: Readonly<Record<string, string>> = {
  githubOwner: "clients.mcpConfig.validation.invalidGithubOwner",
  repoName: "mcpProvisioning.validation.invalidRepoName",
  templateRepo: "mcpProvisioning.validation.templateRepoRequired",
  productionBranch: VALIDATION_KEYS.branch.i18nKey,
  integrationBranch: VALIDATION_KEYS.branchesDistinct.i18nKey,
  secretRefId: "mcpProvisioning.validation.secretRequired",
};

const SECRET_HINTS = {
  usingOrg: { i18nKey: "mcpProvisioning.hints.usingOrgSecret" },
  noEligible: { i18nKey: "mcpProvisioning.hints.noEligibleSecrets" },
} as const;

type ProvisionFormApi = UseFormReturn<McpProvisionRequestInput, unknown, McpProvisionRequest>;

function nullableTrimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function orgBranchDefaults(customer: CustomerView | undefined): {
  readonly githubOwner: string;
  readonly templateRepo: string | null;
  readonly productionBranch: string;
  readonly integrationBranch: string;
} {
  if (customer === undefined) {
    return { githubOwner: "", templateRepo: null, productionBranch: "master", integrationBranch: "testing" };
  }
  return {
    githubOwner: customer.mcpGithubOwner ?? "",
    templateRepo: customer.mcpTemplateRepo,
    productionBranch: customer.mcpProductionBranch,
    integrationBranch: customer.mcpIntegrationBranch,
  };
}

function defaultsFor(product: ProductView, customer: CustomerView | undefined, canViewSecrets: boolean): McpProvisionRequestInput {
  const org = orgBranchDefaults(customer);
  const templateMode = org.templateRepo === null ? "builtin" : "github_template";
  return {
    ...org,
    repoName: suggestMcpRepoName(customer?.slug ?? "", product.slug),
    templateMode,
    secretRefId: canViewSecrets ? (customer?.mcpSecretRefId ?? null) : null,
    visibility: "private",
  };
}

function handoffGitUrlOf(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.problem === null) return null;
  const { errors, meta } = error.problem;
  if (errors === undefined || meta === undefined) return null;
  const metaKey = HANDOFF_META_KEY[errors[0]?.code ?? ""];
  const candidate = metaKey === undefined ? undefined : meta[metaKey];
  return typeof candidate === "string" && isSafeGitUrl(candidate) ? candidate : null;
}

function secretHintKey(hasOrgSecret: boolean, isEmpty: boolean): string | undefined {
  if (hasOrgSecret) return SECRET_HINTS.usingOrg.i18nKey;
  if (isEmpty) return SECRET_HINTS.noEligible.i18nKey;
  return undefined;
}

function HiddenSecretNotice({ hasOrgSecret, error }: { readonly hasOrgSecret: boolean; readonly error: string | undefined }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <span className="text-[13px] font-medium text-foreground">{t("mcpProvisioning.fields.secretRef")}</span>
      <p className="text-[13px] text-muted-foreground">
        {hasOrgSecret ? t("mcpProvisioning.hints.usingOrgSecret") : t("mcpProvisioning.hints.secretPermissionRequired")}
      </p>
      <FieldError message={error} />
    </div>
  );
}

function ProvisionSecretField({ form, customer, canViewSecrets }: { readonly form: ProvisionFormApi; readonly customer: CustomerView | undefined; readonly canViewSecrets: boolean }): ReactElement {
  const { t } = useTranslation();
  const id = useId();
  const secrets = useCustomerSecrets(customer?.id ?? "", canViewSecrets);
  const eligible = filterGithubPatSecrets(secrets.data?.items ?? []);
  const hasOrgSecret = customer?.hasMcpSecretRef === true;
  const error = resolveFieldError(t, form.formState.errors.secretRefId, "mcpProvisioning.validation.secretRequired");
  if (!canViewSecrets) return <HiddenSecretNotice hasOrgSecret={hasOrgSecret} error={error} />;
  const hintKey = secretHintKey(hasOrgSecret, !secrets.isPending && eligible.length === 0);
  const hint = hintKey === undefined ? undefined : t(hintKey);
  const emptyOption = hasOrgSecret ? t("mcpProvisioning.fields.useOrgDefaultSecret") : t("common.select");
  return (
    <FieldShell id={id} label={t("mcpProvisioning.fields.secretRef")} hint={hint} error={error}>
      <NativeSelect
        {...fieldControlProps(id, { hasHint: hint !== undefined, hasError: error !== undefined })}
        {...form.register("secretRefId", { setValueAs: nullableTrimmed })}
      >
        <option value="">{emptyOption}</option>
        {eligible.map((secret) => (
          <option key={secret.id} value={secret.id}>
            {secret.name}
          </option>
        ))}
      </NativeSelect>
    </FieldShell>
  );
}

function ProvisionAlert({ rootMessage, error, onConnectExisting }: { readonly rootMessage: string | undefined; readonly error: unknown; readonly onConnectExisting?: ((gitUrl: string) => void) | undefined }): ReactElement | null {
  const { t } = useTranslation();
  const canCreateRepo = usePermission("repositorios:crear");
  if (rootMessage === undefined && error === null) return null;
  const messageKey = rootMessage ?? problemKey(error);
  const handoffUrl = handoffGitUrlOf(error);
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border border-border bg-danger-soft p-3 text-[13px] leading-5 text-danger-ink">
      <p>{t(alertMessageKey(messageKey, error, handoffUrl))}</p>
      {canCreateRepo && handoffUrl !== null && onConnectExisting !== undefined ? (
        <Button type="button" variant="outline" size="sm" onClick={() => { onConnectExisting(handoffUrl); }}>
          {t("mcpProvisioning.actions.connectExisting")}
        </Button>
      ) : null}
    </div>
  );
}

function ProvisionIdentityFields({ form, isOwnerBlank }: { readonly form: ProvisionFormApi; readonly isOwnerBlank: boolean }): ReactElement {
  const { t } = useTranslation();
  const ids = { owner: useId(), repo: useId(), visLabel: useId() };
  const ownerError = resolveFieldError(t, form.formState.errors.githubOwner, "clients.mcpConfig.validation.invalidGithubOwner");
  const repoError = resolveFieldError(t, form.formState.errors.repoName, "mcpProvisioning.validation.invalidRepoName");
  const ownerHint = isOwnerBlank ? t("mcpProvisioning.hints.missingOwner") : undefined;
  return (
    <>
      <FieldShell id={ids.owner} label={t("mcpProvisioning.fields.githubOwner")} hint={ownerHint} error={ownerError}>
        <Input
          {...fieldControlProps(ids.owner, { hasHint: isOwnerBlank, hasError: ownerError !== undefined })}
          {...form.register("githubOwner")}
          {...(isOwnerBlank ? { "data-autofocus": "" } : {})}
        />
      </FieldShell>
      <FieldShell id={ids.repo} label={t("mcpProvisioning.fields.repoName")} hint={t("mcpProvisioning.hints.repoName")} error={repoError}>
        <Input
          {...fieldControlProps(ids.repo, { hasHint: true, hasError: repoError !== undefined })}
          {...form.register("repoName")}
          {...(isOwnerBlank ? {} : { "data-autofocus": "" })}
        />
      </FieldShell>
      <div role="group" aria-labelledby={ids.visLabel} className="flex items-baseline justify-between gap-4 text-[13px]">
        <span id={ids.visLabel} className="font-medium text-foreground">{t("mcpProvisioning.fields.visibility")}</span>
        <span className="text-muted-foreground">{t("mcpProvisioning.fields.visibilityPrivate")}</span>
      </div>
    </>
  );
}

function ProvisionTemplateFields({ form }: { readonly form: ProvisionFormApi }): ReactElement {
  const { t } = useTranslation();
  const ids = { mode: useId(), template: useId() };
  const templateMode = form.watch("templateMode");
  const templateError = resolveFieldError(t, form.formState.errors.templateRepo, "mcpProvisioning.validation.templateRepoRequired");
  const modeReg = form.register("templateMode", {
    onChange: (event: { target: { value: string } }) => {
      if (event.target.value === "builtin") {
        form.setValue("templateRepo", null, { shouldDirty: true, shouldValidate: true });
        form.clearErrors("templateRepo");
      }
    },
  });
  return (
    <>
      <FieldShell id={ids.mode} label={t("mcpProvisioning.fields.templateMode")}>
        <NativeSelect id={ids.mode} {...modeReg}>
          {TEMPLATE_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {mode === "builtin" ? t("mcpProvisioning.templateMode.builtin") : t("mcpProvisioning.templateMode.githubTemplate")}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
      {templateMode === "github_template" ? (
        <FieldShell
          id={ids.template}
          label={t("mcpProvisioning.fields.templateRepo")}
          hint={t("clients.mcpConfig.validation.invalidTemplateRepo")}
          error={templateError}
        >
          <Input
            {...fieldControlProps(ids.template, { hasHint: true, hasError: templateError !== undefined })}
            {...form.register("templateRepo", { setValueAs: nullableTrimmed })}
          />
        </FieldShell>
      ) : null}
    </>
  );
}

const BRANCH_SPECS = [
  { name: "productionBranch", labelKey: "repos.fields.productionBranch", fallbackKey: VALIDATION_KEYS.branch.i18nKey },
  { name: "integrationBranch", labelKey: "repos.fields.integrationBranch", fallbackKey: VALIDATION_KEYS.branchesDistinct.i18nKey },
] as const;

function ProvisionBranchFields({ form }: { readonly form: ProvisionFormApi }): ReactElement {
  const { t } = useTranslation();
  const baseId = useId();
  return (
    <>
      {BRANCH_SPECS.map((spec) => {
        const id = `${baseId}-${spec.name}`;
        const error = resolveFieldError(t, form.formState.errors[spec.name], spec.fallbackKey);
        return (
          <FieldShell key={spec.name} id={id} label={t(spec.labelKey)} hint={t("repos.hint.branch")} error={error}>
            <Input {...fieldControlProps(id, { hasHint: true, hasError: error !== undefined })} {...form.register(spec.name)} />
          </FieldShell>
        );
      })}
    </>
  );
}

export function McpProvisioningForm({
  product,
  customer,
  onConnectExisting,
}: {
  readonly product: ProductView;
  readonly customer: CustomerView | undefined;
  readonly onConnectExisting?: ((gitUrl: string) => void) | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const canViewSecrets = usePermission("secretos:ver");
  const provision = useProvisionMcpRepository(product.id);
  const defaults = defaultsFor(product, customer, canViewSecrets);
  const form = useForm<McpProvisionRequestInput, unknown, McpProvisionRequest>({
    resolver: zodResolver(mcpProvisionRequestSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: defaults,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, provision.mutateAsync, {
    defaults,
    fieldNames: FIELDS,
    translateFieldError: (err) => {
      if (err.code === "missing_org_credential") return "mcpProvisioning.hints.secretPermissionRequired";
      if (err.code === "github_owner_mismatch") return "mcpProvisioning.errors.ownerMismatch";
      return FIELD_ERROR_KEY[err.path] ?? "validation.required";
    },
  });
  return (
    <ModalForm aria-label={t("mcpProvisioning.actions.create")} onSubmit={onSubmit}>
      <FormBody>
        <ProvisionIdentityFields form={form} isOwnerBlank={defaults.githubOwner.length === 0} />
        <ProvisionTemplateFields form={form} />
        <ProvisionBranchFields form={form} />
        <ProvisionSecretField form={form} customer={customer} canViewSecrets={canViewSecrets} />
        <ProvisionAlert rootMessage={form.formState.errors.root?.message} error={provision.error} onConnectExisting={onConnectExisting} />
      </FormBody>
      <FormActions>
        <SubmitButton pendingLabel={t("mcpProvisioning.actions.provisioning")}>
          {t("mcpProvisioning.actions.submit")}
        </SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
