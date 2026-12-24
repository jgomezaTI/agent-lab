import { useId, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { zodResolver } from "@hookform/resolvers/zod";
import { hostAllowed, type SecretView } from "@agentlab/contracts/vault";
import { REPO_ROLES, isSafeGitUrl, repositoryCreateSchema } from "@agentlab/contracts/clients";
import type { CustomerView, RepoRole, RepositoryCreate, RepositoryCreateInput } from "@agentlab/contracts/clients";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { Input, NativeSelect } from "../../../shared/components/form-fields";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { usePermission } from "../../auth/index";
import { useCustomerSecrets, useRegisterRepository } from "../api/clients";
import { CustomerProductSelects } from "./customer-product-selects";
import { ROLE_LABELS } from "./labels";
import type { RepositoryPrefill } from "./products-section";

const FIELDS = [
  "customerId",
  "productId",
  "repoRole",
  "gitUrl",
  "secretRefId",
  "productionBranch",
  "integrationBranch",
  "allowedPaths",
  "forbiddenPaths",
] as const;

export function splitPaths(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function nullableSecret(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function translateRepoFieldError(path: string): string {
  if (path === "customerId" || path === "productId") return VALIDATION_KEYS.selectRequired.i18nKey;
  if (path === "gitUrl") return VALIDATION_KEYS.gitUrl.i18nKey;
  if (path === "productionBranch") return VALIDATION_KEYS.branch.i18nKey;
  if (path === "integrationBranch") return VALIDATION_KEYS.branchesDistinct.i18nKey;
  if (path === "forbiddenPaths" || path === "allowedPaths") return VALIDATION_KEYS.forbiddenPaths.i18nKey;
  return "validation.required";
}

function branchAndSecretDefaults(
  org: CustomerView | undefined,
  role: RepoRole,
  canViewSecrets: boolean,
): Pick<RepositoryCreateInput, "productionBranch" | "integrationBranch" | "secretRefId"> {
  if (role !== "mcp_server" || org === undefined) {
    return { productionBranch: "master", integrationBranch: "testing", secretRefId: null };
  }
  return {
    productionBranch: org.mcpProductionBranch,
    integrationBranch: org.mcpIntegrationBranch,
    secretRefId: canViewSecrets ? org.mcpSecretRefId : null,
  };
}

function defaultsFor(
  customers: readonly CustomerView[],
  prefill: RepositoryPrefill | undefined,
  canViewSecrets: boolean,
): RepositoryCreateInput {
  const role: RepoRole = prefill?.repoRole ?? "mcp_server";
  const customerId = prefill?.customerId ?? "";
  const org = customers.find((item) => item.id === customerId);
  return {
    customerId,
    productId: prefill?.productId ?? "",
    repoRole: role,
    gitUrl: prefill?.gitUrl ?? "",
    allowedPaths: [],
    forbiddenPaths: [],
    ...branchAndSecretDefaults(org, role, canViewSecrets),
  };
}

function eligibleSecretsFor(secrets: readonly SecretView[], gitUrl: string): readonly SecretView[] {
  const trimmed = gitUrl.trim();
  if (isSafeGitUrl(trimmed)) return secrets.filter((secret) => hostAllowed(trimmed, secret.allowedHost));
  return secrets.filter((secret) => secret.allowedHost !== null);
}

function applyOrgDefaultsOnRoleSwitch(
  form: UseFormReturn<RepositoryCreateInput, unknown, RepositoryCreate>,
  org: CustomerView | undefined,
  canViewSecrets: boolean,
): void {
  if (org === undefined) return;
  const dirty = form.formState.dirtyFields;
  if (dirty.productionBranch !== true) form.setValue("productionBranch", org.mcpProductionBranch, { shouldDirty: false });
  if (dirty.integrationBranch !== true) form.setValue("integrationBranch", org.mcpIntegrationBranch, { shouldDirty: false });
  if (canViewSecrets && dirty.secretRefId !== true) form.setValue("secretRefId", org.mcpSecretRefId, { shouldDirty: false });
}

type RepositoryFormApi = UseFormReturn<RepositoryCreateInput, unknown, RepositoryCreate>;

interface SelectionContext {
  readonly form: RepositoryFormApi;
  readonly customers: readonly CustomerView[];
  readonly canViewSecrets: boolean;
}

function applyCustomerSelection(ctx: SelectionContext, nextCustomerId: string): void {
  ctx.form.setValue("productId", "", { shouldDirty: true });
  const org = ctx.customers.find((item) => item.id === nextCustomerId);
  const next = branchAndSecretDefaults(org, ctx.form.getValues("repoRole"), ctx.canViewSecrets);
  ctx.form.setValue("productionBranch", next.productionBranch, { shouldDirty: false });
  ctx.form.setValue("integrationBranch", next.integrationBranch, { shouldDirty: false });
  ctx.form.setValue("secretRefId", next.secretRefId, { shouldDirty: false });
}

function handleRoleSelection(ctx: SelectionContext, nextRole: string): void {
  if (nextRole !== "mcp_server") return;
  ctx.form.setValue("allowedPaths", [], { shouldDirty: false });
  const org = ctx.customers.find((item) => item.id === ctx.form.getValues("customerId"));
  applyOrgDefaultsOnRoleSwitch(ctx.form, org, ctx.canViewSecrets);
}

function RepoSecretSelect({
  id,
  customerId,
  gitUrl,
  canViewSecrets,
  form,
}: {
  readonly id: string;
  readonly customerId: string;
  readonly gitUrl: string;
  readonly canViewSecrets: boolean;
  readonly form: RepositoryFormApi;
}): ReactElement {
  const { t } = useTranslation();
  const secrets = useCustomerSecrets(customerId, canViewSecrets);
  const eligible = eligibleSecretsFor(secrets.data?.items ?? [], gitUrl);
  const error = resolveFieldError(t, form.formState.errors.secretRefId, VALIDATION_KEYS.selectRequired.i18nKey);
  const hasEmptyHint = canViewSecrets && customerId !== "" && !secrets.isPending && eligible.length === 0;
  let hint: string | undefined;
  if (!canViewSecrets) hint = t("repos.secretRef.noPermissionHint");
  else if (hasEmptyHint) hint = t("clients.mcpConfig.fields.noEligibleSecrets");
  return (
    <FieldShell id={id} label={t("repos.fields.secretRef")} hint={hint} error={error}>
      <NativeSelect
        {...fieldControlProps(id, { hasHint: hint !== undefined, hasError: error !== undefined })}
        disabled={!canViewSecrets}
        {...form.register("secretRefId", { setValueAs: nullableSecret })}
      >
        <option value="">{t("repos.secretRef.public")}</option>
        {eligible.map((secret) => (
          <option key={secret.id} value={secret.id}>
            {secret.name}
          </option>
        ))}
      </NativeSelect>
    </FieldShell>
  );
}

function RepositoryPathFields({
  form,
  selectedRole,
  autofocusForbidden,
}: {
  readonly form: RepositoryFormApi;
  readonly selectedRole: RepoRole;
  readonly autofocusForbidden: Readonly<Record<string, string>>;
}): ReactElement {
  const { t } = useTranslation();
  const ids = { allowed: useId(), forbidden: useId() };
  const { errors } = form.formState;
  const allowedError = resolveFieldError(t, errors.allowedPaths, VALIDATION_KEYS.forbiddenPaths.i18nKey);
  const forbiddenError = resolveFieldError(t, errors.forbiddenPaths, VALIDATION_KEYS.forbiddenPaths.i18nKey);
  return (
    <>
      {selectedRole === "product_app" ? (
        <FieldShell id={ids.allowed} label={t("repos.fields.allowedPaths")} hint={t("repos.fields.allowedPathsHint")} error={allowedError}>
          <Input {...fieldControlProps(ids.allowed, { hasHint: true, hasError: allowedError !== undefined })} {...form.register("allowedPaths", { setValueAs: splitPaths })} />
        </FieldShell>
      ) : null}
      <FieldShell id={ids.forbidden} label={t("repos.fields.forbiddenPaths")} hint={t("repos.hint.forbiddenPaths")} error={forbiddenError}>
        <Input {...fieldControlProps(ids.forbidden, { hasHint: true, hasError: forbiddenError !== undefined })} {...form.register("forbiddenPaths", { setValueAs: splitPaths })} {...autofocusForbidden} />
      </FieldShell>
    </>
  );
}

function RepositoryBranchAndPathFields({
  form,
  selectedRole,
  autofocusUrl,
  autofocusForbidden,
}: {
  readonly form: RepositoryFormApi;
  readonly selectedRole: RepoRole;
  readonly autofocusUrl: Readonly<Record<string, string>>;
  readonly autofocusForbidden: Readonly<Record<string, string>>;
}): ReactElement {
  const { t } = useTranslation();
  const ids = { url: useId(), prod: useId(), integ: useId() };
  const { errors } = form.formState;
  const gitUrlError = resolveFieldError(t, errors.gitUrl, VALIDATION_KEYS.gitUrl.i18nKey);
  const prodError = resolveFieldError(t, errors.productionBranch, VALIDATION_KEYS.branch.i18nKey);
  const integError = resolveFieldError(t, errors.integrationBranch, VALIDATION_KEYS.branch.i18nKey);
  return (
    <>
      <FieldShell id={ids.url} label={t("repos.fields.gitUrl")} hint={t("repos.hint.gitUrl")} error={gitUrlError}>
        <Input {...fieldControlProps(ids.url, { hasHint: true, hasError: gitUrlError !== undefined })} {...form.register("gitUrl")} {...autofocusUrl} />
      </FieldShell>
      <FieldShell id={ids.prod} label={t("repos.fields.productionBranch")} hint={t("repos.hint.branch")} error={prodError}>
        <Input {...fieldControlProps(ids.prod, { hasHint: true, hasError: prodError !== undefined })} {...form.register("productionBranch")} />
      </FieldShell>
      <FieldShell id={ids.integ} label={t("repos.fields.integrationBranch")} hint={t("repos.hint.branch")} error={integError}>
        <Input {...fieldControlProps(ids.integ, { hasHint: true, hasError: integError !== undefined })} {...form.register("integrationBranch")} />
      </FieldShell>
      <RepositoryPathFields form={form} selectedRole={selectedRole} autofocusForbidden={autofocusForbidden} />
    </>
  );
}

/** F3 "Nuevo repositorio" (spec 022 FR-021, spec 024 FR-008/FR-009, spec 026 FR-008..015, FR-022). */
export function RepositoryForm({
  customers,
  prefill,
}: {
  readonly customers: readonly CustomerView[];
  readonly prefill?: RepositoryPrefill | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const canViewSecrets = usePermission("secretos:ver");
  const register = useRegisterRepository();
  const ids = { role: useId(), secret: useId() };
  const defaults = defaultsFor(customers, prefill, canViewSecrets);
  const form = useForm<RepositoryCreateInput, unknown, RepositoryCreate>({
    resolver: zodResolver(repositoryCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: defaults,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, register.mutateAsync, {
    defaults,
    fieldNames: FIELDS,
    translateFieldError: (err) => translateRepoFieldError(err.path),
  });
  const selectedCustomerId = form.watch("customerId");
  const selectedRole = form.watch("repoRole");
  const watchedUrl = form.watch("gitUrl");
  const hasPrefillUrl = (prefill?.gitUrl ?? "").length > 0;
  const autofocusUrl = prefill !== undefined && !hasPrefillUrl ? { "data-autofocus": "" } : {};
  const autofocusForbidden = hasPrefillUrl ? { "data-autofocus": "" } : {};

  const ctx: SelectionContext = { form, customers, canViewSecrets };
  const handleCustomerChange = (nextId: string): void => { applyCustomerSelection(ctx, nextId); };
  const roleReg = form.register("repoRole", {
    onChange: (e: { target: { value: string } }) => { handleRoleSelection(ctx, e.target.value); },
  });

  const { errors } = form.formState;
  return (
    <ModalForm aria-label={t("repos.actions.register")} onSubmit={onSubmit}>
      <FormBody>
        <CustomerProductSelects form={form} customers={customers} onCustomerChange={handleCustomerChange} />
        <FieldShell id={ids.role} label={t("repos.fields.role")}>
          <NativeSelect id={ids.role} {...roleReg}>
            {REPO_ROLES.map((role) => (
              <option key={role} value={role}>
                {t(ROLE_LABELS[role].i18nKey)}
              </option>
            ))}
          </NativeSelect>
        </FieldShell>
        <RepositoryBranchAndPathFields form={form} selectedRole={selectedRole} autofocusUrl={autofocusUrl} autofocusForbidden={autofocusForbidden} />
        <RepoSecretSelect id={ids.secret} customerId={selectedCustomerId} gitUrl={watchedUrl} canViewSecrets={canViewSecrets} form={form} />
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("repos.actions.register")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
