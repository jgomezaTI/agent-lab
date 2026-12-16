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
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { useAnnounceCreated } from "../../../shared/hooks/use-create-section";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { FormActions } from "../../../shared/components/form-actions";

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
  const announce = useAnnounceCreated();
  const failed = useFailureToast();
  const onSubmit = form.handleSubmit(async (values) => {
    await register
      .mutateAsync(values)
      .then(() => {
        form.reset(DEFAULTS);
        announce();
      })
      .catch((error: unknown) => {
        form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
        failed(error);
      });
  });
  const { errors } = form.formState;
  return (
    <form aria-label={t("repos.actions.register")} className="form-stack" onSubmit={(event) => void onSubmit(event)} noValidate>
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
      <FormActions>
        <Button type="submit">
          {t("repos.actions.register")}
        </Button>
      </FormActions>
    </form>
  );
}
