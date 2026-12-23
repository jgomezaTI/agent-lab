import { REPO_ROLES, isSafeGitUrl, repositoryCreateSchema } from "@agentlab/contracts/clients";
import type { CustomerView, RepoRole, RepositoryCreate, RepositoryCreateInput } from "@agentlab/contracts/clients";
import { hostAllowed, type SecretView } from "@agentlab/contracts/vault";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../auth/index";
import { useCustomerSecrets, useRegisterRepository } from "../api/clients";
import { CustomerProductSelects } from "./customer-product-selects";
import { errMsg, fieldAriaProps, FieldError } from "./field-error";
import { ROLE_LABELS } from "./labels";
import type { RepositoryPrefill } from "./products-section";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";

/** "secrets, vendor/private" -> ["secrets", "vendor/private"]. */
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
    gitUrl: "",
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
  readonly form: UseFormReturn<RepositoryCreateInput, unknown, RepositoryCreate>;
}): ReactElement {
  const { t } = useTranslation();
  const secrets = useCustomerSecrets(customerId, canViewSecrets);
  const eligible = eligibleSecretsFor(secrets.data?.items ?? [], gitUrl);
  const error = form.formState.errors.secretRefId?.message;
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const hasEmptyHint = customerId !== "" && !secrets.isPending && eligible.length === 0;
  if (!canViewSecrets) {
    return (
      <>
        <Label htmlFor={id}>{t("repos.fields.secretRef")}</Label>
        <p id={hintId} className="text-[13px] text-muted-foreground">{t("clients.mcpConfig.fields.secretPermissionRequired")}</p>
      </>
    );
  }
  return (
    <>
      <Label htmlFor={id}>{t("repos.fields.secretRef")}</Label>
      <NativeSelect
        id={id}
        {...fieldAriaProps(id, error, hasEmptyHint ? hintId : undefined)}
        {...form.register("secretRefId", { setValueAs: nullableSecret })}
      >
        <option value="">{t("repos.fields.noSecret")}</option>
        {eligible.map((secret) => (
          <option key={secret.id} value={secret.id}>{secret.name}</option>
        ))}
      </NativeSelect>
      {hasEmptyHint ? <p id={hintId} className="text-[13px] text-muted-foreground">{t("clients.mcpConfig.fields.noEligibleSecrets")}</p> : null}
      <FieldError id={errId} message={error} />
    </>
  );
}

function RepositoryBranchAndPathFields({
  form,
  selectedRole,
  autofocusUrl,
}: {
  readonly form: UseFormReturn<RepositoryCreateInput, unknown, RepositoryCreate>;
  readonly selectedRole: RepoRole;
  readonly autofocusUrl: Readonly<Record<string, string>>;
}): ReactElement {
  const { t } = useTranslation();
  const ids = { url: useId(), prod: useId(), integ: useId(), allowed: useId(), forbidden: useId() };
  const { errors } = form.formState;
  return (
    <>
      <Label htmlFor={ids.url}>{t("repos.fields.gitUrl")}</Label>
      <Input id={ids.url} {...fieldAriaProps(ids.url, errMsg(errors, "gitUrl"))} {...form.register("gitUrl")} {...autofocusUrl} />
      <FieldError id={`${ids.url}-err`} message={errMsg(errors, "gitUrl")} />

      <Label htmlFor={ids.prod}>{t("repos.fields.productionBranch")}</Label>
      <Input id={ids.prod} {...fieldAriaProps(ids.prod, errMsg(errors, "productionBranch"))} {...form.register("productionBranch")} />
      <FieldError id={`${ids.prod}-err`} message={errMsg(errors, "productionBranch")} />

      <Label htmlFor={ids.integ}>{t("repos.fields.integrationBranch")}</Label>
      <Input id={ids.integ} {...fieldAriaProps(ids.integ, errMsg(errors, "integrationBranch"))} {...form.register("integrationBranch")} />
      <FieldError id={`${ids.integ}-err`} message={errMsg(errors, "integrationBranch")} />

      {selectedRole === "product_app" ? (
        <>
          <Label htmlFor={ids.allowed}>{t("repos.fields.allowedPaths")}</Label>
          <Input
            id={ids.allowed}
            {...fieldAriaProps(ids.allowed, errMsg(errors, "allowedPaths"), `${ids.allowed}-hint`)}
            {...form.register("allowedPaths", { setValueAs: splitPaths })}
          />
          <p id={`${ids.allowed}-hint`} className="text-[13px] text-muted-foreground">{t("repos.fields.allowedPathsHint")}</p>
          <FieldError id={`${ids.allowed}-err`} message={errMsg(errors, "allowedPaths")} />
        </>
      ) : null}

      <Label htmlFor={ids.forbidden}>{t("repos.fields.forbiddenPaths")}</Label>
      <Input id={ids.forbidden} {...fieldAriaProps(ids.forbidden, errMsg(errors, "forbiddenPaths"))} {...form.register("forbiddenPaths", { setValueAs: splitPaths })} />
      <FieldError id={`${ids.forbidden}-err`} message={errMsg(errors, "forbiddenPaths")} />
    </>
  );
}

/** F3 "Nuevo repositorio" (spec 022 FR-021, extended in spec 024 FR-008/FR-009). */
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
    defaultValues: defaults,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, register.mutateAsync, { defaults });
  const selectedCustomerId = form.watch("customerId");
  const selectedRole = form.watch("repoRole");
  const watchedUrl = form.watch("gitUrl");
  const autofocusUrl = prefill === undefined ? {} : { "data-autofocus": "" };

  const handleCustomerChange = (nextCustomerId: string): void => {
    form.setValue("productId", "", { shouldDirty: true });
    const org = customers.find((item) => item.id === nextCustomerId);
    const next = branchAndSecretDefaults(org, form.getValues("repoRole"), canViewSecrets);
    form.setValue("productionBranch", next.productionBranch, { shouldDirty: false });
    form.setValue("integrationBranch", next.integrationBranch, { shouldDirty: false });
    form.setValue("secretRefId", next.secretRefId, { shouldDirty: false });
  };

  const roleReg = form.register("repoRole", {
    onChange: (event: { target: { value: string } }) => {
      if (event.target.value !== "mcp_server") return;
      form.setValue("allowedPaths", [], { shouldDirty: false });
      const org = customers.find((item) => item.id === form.getValues("customerId"));
      applyOrgDefaultsOnRoleSwitch(form, org, canViewSecrets);
    },
  });

  return (
    <ModalForm aria-label={t("repos.actions.register")} onSubmit={onSubmit}>
      <FormBody>
        <CustomerProductSelects form={form} customers={customers} onCustomerChange={handleCustomerChange} />
        <Label htmlFor={ids.role}>{t("repos.fields.role")}</Label>
        <NativeSelect id={ids.role} {...roleReg}>
          {REPO_ROLES.map((role) => (
            <option key={role} value={role}>{t(ROLE_LABELS[role].i18nKey)}</option>
          ))}
        </NativeSelect>
        <RepositoryBranchAndPathFields form={form} selectedRole={selectedRole} autofocusUrl={autofocusUrl} />
        <RepoSecretSelect id={ids.secret} customerId={selectedCustomerId} gitUrl={watchedUrl} canViewSecrets={canViewSecrets} form={form} />
        <FieldError message={errMsg(form.formState.errors, "root")} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("repos.actions.register")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
