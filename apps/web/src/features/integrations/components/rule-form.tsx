import type { CustomerView } from "@agentlab/contracts/clients";
import { routingRuleCreateSchema, type RoutingRuleCreate, type RoutingRuleCreateInput } from "@agentlab/contracts/integrations";
import { PROPOSAL_MODES } from "@agentlab/contracts/mcp-factory";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { useProducts } from "../../clients/index";
import { useCreateRule, useProductRepositories } from "../api/integrations";
import { Choices, CustomerField, FormAlerts } from "./form-parts";
import { MODE_LABELS } from "./labels";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";

const DEFAULTS: RoutingRuleCreateInput = {
  customerId: "",
  jiraProjectKey: "",
  triggerLabel: "",
  productId: "",
  repositoryId: "",
  defaultMode: "mcp_custom_tool",
  shouldAutoOpenDraftPr: false,
};

/** F7 "Nueva regla de enrutamiento" (spec 022 FR-025). The rule decides the proposal mode; the API re-checks product, repository and role (016 never opens a PR on its own). */
export function RuleForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateRule();
  const ids = { project: useId(), label: useId(), product: useId(), repository: useId(), mode: useId() };
  const form = useForm<RoutingRuleCreateInput, unknown, RoutingRuleCreate>({ resolver: zodResolver(routingRuleCreateSchema), defaultValues: DEFAULTS });
  const customerId = form.watch("customerId");
  const products = useProducts(customerId).data?.items ?? [];
  const repositories = useProductRepositories(customerId, form.watch("productId")).data?.items ?? [];
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, { defaults: DEFAULTS });
  return (
    <ModalForm aria-label={t("integrations.jira.addRule")} onSubmit={onSubmit}>
      <FormBody>
      <CustomerField customers={customers} field={form.register("customerId")} />
      <Label htmlFor={ids.project}>{t("integrations.rules.project")}</Label>
      <Input id={ids.project} {...form.register("jiraProjectKey")} />
      <Label htmlFor={ids.label}>{t("integrations.rules.label")}</Label>
      <Input id={ids.label} {...form.register("triggerLabel")} />
      <Label htmlFor={ids.product}>{t("integrations.fields.product")}</Label>
      <NativeSelect id={ids.product} {...form.register("productId")}>
        <Choices choices={products.map((product) => ({ id: product.id, label: product.displayName }))} />
      </NativeSelect>
      <Label htmlFor={ids.repository}>{t("integrations.rules.repository")}</Label>
      <NativeSelect id={ids.repository} {...form.register("repositoryId")}>
        <Choices choices={repositories.map((repository) => ({ id: repository.id, label: repository.gitUrl }))} />
      </NativeSelect>
      <Label htmlFor={ids.mode}>{t("integrations.rules.mode")}</Label>
      <NativeSelect id={ids.mode} {...form.register("defaultMode")}>
        {PROPOSAL_MODES.map((mode) => (
          <option key={mode} value={mode}>
            {t(MODE_LABELS[mode].i18nKey)}
          </option>
        ))}
      </NativeSelect>
      <FormAlerts errors={form.formState.errors} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("integrations.jira.addRule")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
