import { useId, type ReactElement } from "react";
import type { FieldErrors, Path, UseFormRegister } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Input, Label } from "../../../shared/components/form-fields";
import { errMsg, fieldAriaProps, FieldError } from "./field-error";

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
  const record = errors as Readonly<Record<string, { readonly message?: unknown } | undefined>>;
  return (
    <>
      <Label htmlFor={ids.owner}>{t("clients.mcpConfig.fields.githubOwner")}</Label>
      <Input id={ids.owner} {...fieldAriaProps(ids.owner, errMsg(record, "mcpGithubOwner"))} {...register("mcpGithubOwner" as Path<T>, { setValueAs: nullableText })} />
      <FieldError id={`${ids.owner}-err`} message={errMsg(record, "mcpGithubOwner")} />

      <Label htmlFor={ids.template}>{t("clients.mcpConfig.fields.templateRepo")}</Label>
      <Input id={ids.template} {...fieldAriaProps(ids.template, errMsg(record, "mcpTemplateRepo"))} {...register("mcpTemplateRepo" as Path<T>, { setValueAs: nullableText })} />
      <FieldError id={`${ids.template}-err`} message={errMsg(record, "mcpTemplateRepo")} />

      <Label htmlFor={ids.prod}>{t("clients.mcpConfig.fields.productionBranch")}</Label>
      <Input id={ids.prod} {...fieldAriaProps(ids.prod, errMsg(record, "mcpProductionBranch"))} {...register("mcpProductionBranch" as Path<T>)} />
      <FieldError id={`${ids.prod}-err`} message={errMsg(record, "mcpProductionBranch")} />

      <Label htmlFor={ids.integ}>{t("clients.mcpConfig.fields.integrationBranch")}</Label>
      <Input id={ids.integ} {...fieldAriaProps(ids.integ, errMsg(record, "mcpIntegrationBranch"))} {...register("mcpIntegrationBranch" as Path<T>)} />
      <FieldError id={`${ids.integ}-err`} message={errMsg(record, "mcpIntegrationBranch")} />
    </>
  );
}
