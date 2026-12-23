import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { customerCreateSchema, type CustomerCreate, type CustomerCreateInput } from "@agentlab/contracts/clients";
import { Input } from "../../../shared/components/form-fields";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { resolveFieldError } from "../../../shared/i18n/field-validation";
import { useCreateCustomer } from "../api/clients";
import { McpConfigFields } from "./mcp-config-fields";

const DEFAULTS: CustomerCreateInput = {
  slug: "",
  displayName: "",
  mcpGithubOwner: null,
  mcpTemplateRepo: null,
  mcpProductionBranch: "master",
  mcpIntegrationBranch: "testing",
};
const FIELDS = [
  "slug",
  "displayName",
  "mcpGithubOwner",
  "mcpTemplateRepo",
  "mcpProductionBranch",
  "mcpIntegrationBranch",
] as const;

/** F1 "Nuevo cliente" (spec 022 FR-019, extended in spec 024 FR-002, spec 026 FR-008..015). */
export function CustomerForm(): ReactElement {
  const { t } = useTranslation();
  const create = useCreateCustomer();
  const slugId = useId();
  const nameId = useId();
  const form = useForm<CustomerCreateInput, unknown, CustomerCreate>({
    resolver: zodResolver(customerCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: DEFAULTS,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, {
    defaults: DEFAULTS,
    fieldNames: FIELDS,
    translateFieldError: (err) => {
      if (err.path === "slug") return "validation.slug";
      if (err.path === "displayName") return "validation.displayName";
      return err.message;
    },
  });
  const { errors } = form.formState;
  const slugError = resolveFieldError(t, errors.slug, "validation.slug");
  const nameError = resolveFieldError(t, errors.displayName, "validation.displayName");
  return (
    <ModalForm aria-label={t("clients.actions.create")} onSubmit={onSubmit}>
      <FormBody>
        <FieldShell id={slugId} label={t("clients.fields.slug")} hint={t("clients.hint.slug")} error={slugError}>
          <Input {...fieldControlProps(slugId, { hasHint: true, hasError: slugError !== undefined })} {...form.register("slug")} />
        </FieldShell>
        <FieldShell id={nameId} label={t("clients.fields.displayName")} error={nameError}>
          <Input {...fieldControlProps(nameId, { hasError: nameError !== undefined })} {...form.register("displayName")} />
        </FieldShell>
        <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">{t("clients.mcpConfig.sectionTitle")}</legend>
          <p className="text-[13px] text-muted-foreground">{t("clients.mcpConfig.sectionHint")}</p>
          <McpConfigFields register={form.register} errors={errors} />
        </fieldset>
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("clients.actions.create")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
