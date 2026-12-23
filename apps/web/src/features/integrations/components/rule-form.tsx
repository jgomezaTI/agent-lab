import type { CustomerView } from "@agentlab/contracts/clients";
import { routingRuleCreateSchema, type RoutingRuleCreate, type RoutingRuleCreateInput } from "@agentlab/contracts/integrations";
import { PROPOSAL_MODES } from "@agentlab/contracts/mcp-factory";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { Input, NativeSelect } from "../../../shared/components/form-fields";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useProducts } from "../../clients/index";
import { useCreateRule, useProductRepositories } from "../api/integrations";
import { Choices, CustomerField } from "./form-parts";
import { MODE_LABELS } from "./labels";

const DEFAULTS: RoutingRuleCreateInput = {
  customerId: "",
  jiraProjectKey: "",
  triggerLabel: "",
  productId: "",
  repositoryId: "",
  defaultMode: "mcp_custom_tool",
  shouldAutoOpenDraftPr: false,
};

const FIELDS = ["customerId", "jiraProjectKey", "triggerLabel", "productId", "repositoryId", "defaultMode"] as const;

function translateRuleFieldError(path: string): string {
  if (path === "jiraProjectKey") return "validation.jiraProjectKey";
  if (path === "triggerLabel") return "validation.triggerLabel";
  return VALIDATION_KEYS.selectRequired.i18nKey;
}

/** F8 "Nueva regla de enrutamiento" (spec 022 FR-025, spec 026 FR-008..015). */
export function RuleForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateRule();
  const ids = { project: useId(), label: useId(), product: useId(), repository: useId(), mode: useId() };
  const form = useForm<RoutingRuleCreateInput, unknown, RoutingRuleCreate>({
    resolver: zodResolver(routingRuleCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true, defaultValues: DEFAULTS,
  });
  const customerId = form.watch("customerId");
  const products = useProducts(customerId).data?.items ?? [];
  const repositories = useProductRepositories(customerId, form.watch("productId")).data?.items ?? [];
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, { defaults: DEFAULTS, fieldNames: FIELDS, translateFieldError: (err) => translateRuleFieldError(err.path) });
  const { errors } = form.formState;
  const customerError = resolveFieldError(t, errors.customerId, VALIDATION_KEYS.selectRequired.i18nKey);
  const projectError = resolveFieldError(t, errors.jiraProjectKey, form.getValues("jiraProjectKey").trim().length === 0 ? VALIDATION_KEYS.required.i18nKey : "validation.jiraProjectKey");
  const labelError = resolveFieldError(t, errors.triggerLabel, form.getValues("triggerLabel").trim().length === 0 ? VALIDATION_KEYS.required.i18nKey : "validation.triggerLabel");
  const productError = resolveFieldError(t, errors.productId, VALIDATION_KEYS.selectRequired.i18nKey);
  const repoError = resolveFieldError(t, errors.repositoryId, VALIDATION_KEYS.selectRequired.i18nKey);
  return (
    <ModalForm aria-label={t("integrations.jira.addRule")} onSubmit={onSubmit}>
      <FormBody>
        <CustomerField customers={customers} field={form.register("customerId")} error={customerError} />
        <FieldShell id={ids.project} label={t("integrations.rules.project")} hint={t("integrations.hint.projectKey")} error={projectError}>
          <Input {...fieldControlProps(ids.project, { hasHint: true, hasError: projectError !== undefined })} {...form.register("jiraProjectKey")} />
        </FieldShell>
        <FieldShell id={ids.label} label={t("integrations.rules.label")} hint={t("integrations.hint.triggerLabel")} error={labelError}>
          <Input {...fieldControlProps(ids.label, { hasHint: true, hasError: labelError !== undefined })} {...form.register("triggerLabel")} />
        </FieldShell>
        <FieldShell id={ids.product} label={t("integrations.fields.product")} error={productError}>
          <NativeSelect {...fieldControlProps(ids.product, { hasError: productError !== undefined })} {...form.register("productId")}>
            <Choices choices={products.map((product) => ({ id: product.id, label: product.displayName }))} />
          </NativeSelect>
        </FieldShell>
        <FieldShell id={ids.repository} label={t("integrations.rules.repository")} error={repoError}>
          <NativeSelect {...fieldControlProps(ids.repository, { hasError: repoError !== undefined })} {...form.register("repositoryId")}>
            <Choices choices={repositories.map((repository) => ({ id: repository.id, label: repository.gitUrl }))} />
          </NativeSelect>
        </FieldShell>
        <FieldShell id={ids.mode} label={t("integrations.rules.mode")}>
          <NativeSelect id={ids.mode} {...form.register("defaultMode")}>
            {PROPOSAL_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {t(MODE_LABELS[mode].i18nKey)}
              </option>
            ))}
          </NativeSelect>
        </FieldShell>
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("integrations.jira.addRule")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
