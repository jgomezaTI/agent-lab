import { useId, type ReactElement } from "react";
import type { FieldErrors, Path, UseFormRegister } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { Input } from "../../../shared/components/form-fields";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";

export interface McpConfigFieldsShape {
  mcpGithubOwner?: string | null | undefined;
  mcpTemplateRepo?: string | null | undefined;
  mcpProductionBranch?: string | undefined;
  mcpIntegrationBranch?: string | undefined;
}

export function nullableText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

type FieldErrorLike = { readonly message?: string | undefined; readonly type?: string | undefined } | undefined;

/** Shared organization MCP default inputs used by both CustomerForm and CustomerMcpConfigForm. */
export function McpConfigFields<T extends McpConfigFieldsShape>({
  register,
  errors,
}: {
  readonly register: UseFormRegister<T>;
  readonly errors: FieldErrors<T>;
}): ReactElement {
  const { t } = useTranslation();
  const ids = { owner: useId(), template: useId(), prod: useId(), integ: useId() };
  const record = errors as Readonly<Record<string, FieldErrorLike>>;
  const ownerError = resolveFieldError(t, record.mcpGithubOwner, "clients.mcpConfig.validation.invalidGithubOwner");
  const templateError = resolveFieldError(t, record.mcpTemplateRepo, "clients.mcpConfig.validation.invalidTemplateRepo");
  const prodError = resolveFieldError(t, record.mcpProductionBranch, VALIDATION_KEYS.branch.i18nKey);
  const integError = resolveFieldError(t, record.mcpIntegrationBranch, VALIDATION_KEYS.branch.i18nKey);
  return (
    <>
      <FieldShell id={ids.owner} label={t("clients.mcpConfig.fields.githubOwner")} error={ownerError}>
        <Input
          {...fieldControlProps(ids.owner, { hasError: ownerError !== undefined })}
          {...register("mcpGithubOwner" as Path<T>, { setValueAs: nullableText })}
        />
      </FieldShell>
      <FieldShell id={ids.template} label={t("clients.mcpConfig.fields.templateRepo")} error={templateError}>
        <Input
          {...fieldControlProps(ids.template, { hasError: templateError !== undefined })}
          {...register("mcpTemplateRepo" as Path<T>, { setValueAs: nullableText })}
        />
      </FieldShell>
      <FieldShell id={ids.prod} label={t("clients.mcpConfig.fields.productionBranch")} error={prodError}>
        <Input
          {...fieldControlProps(ids.prod, { hasError: prodError !== undefined })}
          {...register("mcpProductionBranch" as Path<T>)}
        />
      </FieldShell>
      <FieldShell id={ids.integ} label={t("clients.mcpConfig.fields.integrationBranch")} error={integError}>
        <Input
          {...fieldControlProps(ids.integ, { hasError: integError !== undefined })}
          {...register("mcpIntegrationBranch" as Path<T>)}
        />
      </FieldShell>
    </>
  );
}
