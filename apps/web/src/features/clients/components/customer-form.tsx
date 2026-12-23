import { customerCreateSchema, type CustomerCreate, type CustomerCreateInput } from "@agentlab/contracts/clients";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useCreateCustomer } from "../api/clients";
import { errMsg, fieldAriaProps, FieldError } from "./field-error";
import { McpConfigFields } from "./mcp-config-fields";
import { Input, Label } from "../../../shared/components/form-fields";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";

const DEFAULTS: CustomerCreateInput = {
  slug: "",
  displayName: "",
  mcpGithubOwner: null,
  mcpTemplateRepo: null,
  mcpProductionBranch: "master",
  mcpIntegrationBranch: "testing",
};

/** F1 "Nuevo cliente" (spec 022 FR-019, extended in spec 024 FR-002 to md with optional MCP defaults). */
export function CustomerForm(): ReactElement {
  const { t } = useTranslation();
  const create = useCreateCustomer();
  const ids = { slug: useId(), name: useId() };
  const form = useForm<CustomerCreateInput, unknown, CustomerCreate>({
    resolver: zodResolver(customerCreateSchema),
    defaultValues: DEFAULTS,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, { defaults: DEFAULTS });
  const { errors } = form.formState;
  return (
    <ModalForm aria-label={t("clients.actions.create")} onSubmit={onSubmit}>
      <FormBody>
        <Label htmlFor={ids.slug}>{t("clients.fields.slug")}</Label>
        <Input id={ids.slug} {...fieldAriaProps(ids.slug, errMsg(errors, "slug"))} {...form.register("slug")} />
        <FieldError id={`${ids.slug}-err`} message={errMsg(errors, "slug")} />

        <Label htmlFor={ids.name}>{t("clients.fields.displayName")}</Label>
        <Input id={ids.name} {...fieldAriaProps(ids.name, errMsg(errors, "displayName"))} {...form.register("displayName")} />
        <FieldError id={`${ids.name}-err`} message={errMsg(errors, "displayName")} />

        <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">{t("clients.mcpConfig.sectionTitle")}</legend>
          <p className="text-[13px] text-muted-foreground">{t("clients.mcpConfig.sectionHint")}</p>
          <McpConfigFields register={form.register} errors={errors} />
        </fieldset>

        <FieldError message={errMsg(errors, "root")} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("clients.actions.create")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
