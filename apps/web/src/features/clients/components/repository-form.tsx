import { REPO_ROLES, repositoryCreateSchema } from "@agentlab/contracts/clients";
import type { CustomerView, RepositoryCreate, RepositoryCreateInput } from "@agentlab/contracts/clients";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { Input, NativeSelect } from "../../../shared/components/form-fields";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { usePermission } from "../../auth/index";
import { useCustomerActiveSecrets, useRegisterRepository } from "../api/clients";
import { CustomerProductSelects } from "./customer-product-selects";
import { ROLE_LABELS } from "./labels";

/** "secrets, vendor/private" -> ["secrets", "vendor/private"]. */
export function splitPaths(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

const DEFAULTS: RepositoryCreateInput = {
  customerId: "",
  productId: "",
  repoRole: "mcp_server",
  gitUrl: "",
  productionBranch: "master",
  integrationBranch: "testing",
  allowedPaths: [],
  forbiddenPaths: [],
  secretRefId: null,
};

const FIELDS = [
  "customerId",
  "productId",
  "repoRole",
  "gitUrl",
  "secretRefId",
  "productionBranch",
  "integrationBranch",
  "forbiddenPaths",
] as const;

function translateRepoFieldError(path: string): string {
  if (path === "customerId" || path === "productId") return VALIDATION_KEYS.selectRequired.i18nKey;
  if (path === "gitUrl") return VALIDATION_KEYS.gitUrl.i18nKey;
  if (path === "productionBranch") return VALIDATION_KEYS.branch.i18nKey;
  if (path === "integrationBranch") return VALIDATION_KEYS.branchesDistinct.i18nKey;
  if (path === "forbiddenPaths") return VALIDATION_KEYS.forbiddenPaths.i18nKey;
  return "validation.required";
}

type RepositoryFormApi = UseFormReturn<RepositoryCreateInput, unknown, RepositoryCreate>;
type RepositoryFieldIds = { readonly role: string; readonly url: string; readonly secret: string; readonly prod: string; readonly integ: string; readonly forbidden: string };

/** Role, Git URL, clone secret and branch fields of F3. */
function RepositoryDetailFields({
  form,
  ids,
  activeSecrets,
  canViewSecrets,
}: {
  readonly form: RepositoryFormApi;
  readonly ids: RepositoryFieldIds;
  readonly activeSecrets: readonly { readonly id: string; readonly name: string }[];
  readonly canViewSecrets: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const { errors } = form.formState;
  const gitUrlError = resolveFieldError(t, errors.gitUrl, VALIDATION_KEYS.gitUrl.i18nKey);
  const prodError = resolveFieldError(t, errors.productionBranch, VALIDATION_KEYS.branch.i18nKey);
  const integError = resolveFieldError(t, errors.integrationBranch, VALIDATION_KEYS.branch.i18nKey);
  return (
    <>
      <FieldShell id={ids.role} label={t("repos.fields.role")}>
        <NativeSelect id={ids.role} {...form.register("repoRole")}>
          {REPO_ROLES.map((role) => (
            <option key={role} value={role}>
              {t(ROLE_LABELS[role].i18nKey)}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
      <FieldShell id={ids.url} label={t("repos.fields.gitUrl")} hint={t("repos.hint.gitUrl")} error={gitUrlError}>
        <Input {...fieldControlProps(ids.url, { hasHint: true, hasError: gitUrlError !== undefined })} {...form.register("gitUrl")} />
      </FieldShell>
      <FieldShell
        id={ids.secret}
        label={t("repos.fields.secretRef")}
        hint={canViewSecrets ? undefined : t("repos.secretRef.noPermissionHint")}
      >
        <NativeSelect
          id={ids.secret}
          disabled={!canViewSecrets}
          {...form.register("secretRefId", {
            setValueAs: (value: unknown) => (typeof value === "string" && value.length > 0 ? value : null),
          })}
        >
          <option value="">{t("repos.secretRef.public")}</option>
          {activeSecrets.map((secret) => (
            <option key={secret.id} value={secret.id}>
              {secret.name}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
      <FieldShell id={ids.prod} label={t("repos.fields.productionBranch")} hint={t("repos.hint.branch")} error={prodError}>
        <Input {...fieldControlProps(ids.prod, { hasHint: true, hasError: prodError !== undefined })} {...form.register("productionBranch")} />
      </FieldShell>
      <FieldShell id={ids.integ} label={t("repos.fields.integrationBranch")} hint={t("repos.hint.branch")} error={integError}>
        <Input {...fieldControlProps(ids.integ, { hasHint: true, hasError: integError !== undefined })} {...form.register("integrationBranch")} />
      </FieldShell>
    </>
  );
}

/** F3 "Nuevo repositorio" (spec 022 FR-021, spec 026 FR-008..015, FR-022). */
export function RepositoryForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const register = useRegisterRepository();
  const ids = { role: useId(), url: useId(), secret: useId(), prod: useId(), integ: useId(), forbidden: useId() };
  const form = useForm<RepositoryCreateInput, unknown, RepositoryCreate>({
    resolver: zodResolver(repositoryCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: DEFAULTS,
  });
  const canViewSecrets = usePermission("secretos:ver");
  const customerId = form.watch("customerId");
  const activeSecrets = (useCustomerActiveSecrets(customerId).data?.items ?? []).filter(
    (secret) => secret.status === "active",
  );
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, register.mutateAsync, {
    defaults: DEFAULTS,
    fieldNames: FIELDS,
    translateFieldError: (err) => translateRepoFieldError(err.path),
  });
  const { errors } = form.formState;
  const forbiddenError = resolveFieldError(t, errors.forbiddenPaths, VALIDATION_KEYS.forbiddenPaths.i18nKey);
  return (
    <ModalForm aria-label={t("repos.actions.register")} onSubmit={onSubmit}>
      <FormBody>
        <CustomerProductSelects form={form} customers={customers} />
        <RepositoryDetailFields form={form} ids={ids} activeSecrets={activeSecrets} canViewSecrets={canViewSecrets} />
        <FieldShell id={ids.forbidden} label={t("repos.fields.forbiddenPaths")} hint={t("repos.hint.forbiddenPaths")} error={forbiddenError}>
          <Input
            {...fieldControlProps(ids.forbidden, { hasHint: true, hasError: forbiddenError !== undefined })}
            {...form.register("forbiddenPaths", { setValueAs: splitPaths })}
          />
        </FieldShell>
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("repos.actions.register")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
