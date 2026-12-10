import { REPO_ROLES, repositoryCreateSchema } from "@agentlab/contracts/clients";
import type { CustomerView, RepositoryCreate, RepositoryCreateInput } from "@agentlab/contracts/clients";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useRegisterRepository } from "../api/clients";
import { CustomerProductSelects } from "./customer-product-selects";
import { FieldError } from "./field-error";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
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

export function RepositoryForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const register = useRegisterRepository();
  const ids = { role: useId(), url: useId(), prod: useId(), integ: useId(), forbidden: useId() };
  const form = useForm<RepositoryCreateInput, unknown, RepositoryCreate>({ resolver: zodResolver(repositoryCreateSchema), defaultValues: DEFAULTS });
  const onSubmit = form.handleSubmit(async (values) => {
    await register
      .mutateAsync(values)
      .then(() => {
        form.reset(DEFAULTS);
      })
      .catch(() => {
        form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
      });
  });
  const { errors } = form.formState;
  return (
    <form aria-label={t("repos.actions.register")} className="grid max-w-xl grid-cols-2 gap-2" onSubmit={(event) => void onSubmit(event)} noValidate>
      <CustomerProductSelects form={form} customers={customers} />
      <label htmlFor={ids.role}>{t("repos.fields.role")}</label>
      <select id={ids.role} className="rounded border px-2 py-1" {...form.register("repoRole")}>
        {REPO_ROLES.map((role) => (
          <option key={role} value={role}>
            {t(ROLE_LABELS[role].i18nKey)}
          </option>
        ))}
      </select>
      <label htmlFor={ids.url}>{t("repos.fields.gitUrl")}</label>
      <input id={ids.url} className="rounded border px-2 py-1" {...form.register("gitUrl")} />
      <label htmlFor={ids.prod}>{t("repos.fields.productionBranch")}</label>
      <input id={ids.prod} className="rounded border px-2 py-1" {...form.register("productionBranch")} />
      <label htmlFor={ids.integ}>{t("repos.fields.integrationBranch")}</label>
      <input id={ids.integ} className="rounded border px-2 py-1" {...form.register("integrationBranch")} />
      <label htmlFor={ids.forbidden}>{t("repos.fields.forbiddenPaths")}</label>
      <input id={ids.forbidden} className="rounded border px-2 py-1" {...form.register("forbiddenPaths", { setValueAs: splitPaths })} />
      <div className="col-span-2">
        <FieldError message={errors.customerId?.message ?? errors.productId?.message} />
        <FieldError message={errors.gitUrl?.message} />
        <FieldError message={errors.integrationBranch?.message} />
        <FieldError message={errors.forbiddenPaths?.message} />
        <FieldError message={errors.root?.message} />
      </div>
      <Button type="submit" className="col-span-2">
        {t("repos.actions.register")}
      </Button>
    </form>
  );
}
