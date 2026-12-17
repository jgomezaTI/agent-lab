import { REPO_ROLES, repositoryCreateSchema } from "@agentlab/contracts/clients";
import type { CustomerView, RepositoryCreate, RepositoryCreateInput } from "@agentlab/contracts/clients";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useRegisterRepository } from "../api/clients";
import { CustomerProductSelects } from "./customer-product-selects";
import { FieldError } from "./field-error";
import { ROLE_LABELS } from "./labels";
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

/** F3 "Nuevo repositorio" (spec 022 FR-021): the longest form, so its body scrolls inside the dialog (AC-02). */
export function RepositoryForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const register = useRegisterRepository();
  const ids = { role: useId(), url: useId(), prod: useId(), integ: useId(), forbidden: useId() };
  const form = useForm<RepositoryCreateInput, unknown, RepositoryCreate>({ resolver: zodResolver(repositoryCreateSchema), defaultValues: DEFAULTS });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, register.mutateAsync, { defaults: DEFAULTS });
  const { errors } = form.formState;
  return (
    <ModalForm aria-label={t("repos.actions.register")} onSubmit={onSubmit}>
      <FormBody>
      <CustomerProductSelects form={form} customers={customers} />
      <Label htmlFor={ids.role}>{t("repos.fields.role")}</Label>
      <NativeSelect id={ids.role} {...form.register("repoRole")}>
        {REPO_ROLES.map((role) => (
          <option key={role} value={role}>
            {t(ROLE_LABELS[role].i18nKey)}
          </option>
        ))}
      </NativeSelect>
      <Label htmlFor={ids.url}>{t("repos.fields.gitUrl")}</Label>
      <Input id={ids.url} {...form.register("gitUrl")} />
      <Label htmlFor={ids.prod}>{t("repos.fields.productionBranch")}</Label>
      <Input id={ids.prod} {...form.register("productionBranch")} />
      <Label htmlFor={ids.integ}>{t("repos.fields.integrationBranch")}</Label>
      <Input id={ids.integ} {...form.register("integrationBranch")} />
      <Label htmlFor={ids.forbidden}>{t("repos.fields.forbiddenPaths")}</Label>
      <Input id={ids.forbidden} {...form.register("forbiddenPaths", { setValueAs: splitPaths })} />
      <div className="self-start">
        <FieldError message={errors.customerId?.message ?? errors.productId?.message} />
        <FieldError message={errors.gitUrl?.message} />
        <FieldError message={errors.integrationBranch?.message} />
        <FieldError message={errors.forbiddenPaths?.message} />
        <FieldError message={errors.root?.message} />
      </div>
      </FormBody>
      <FormActions>
        <SubmitButton>{t("repos.actions.register")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
