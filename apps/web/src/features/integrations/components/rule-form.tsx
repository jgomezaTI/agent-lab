import type { CustomerView } from "@agentlab/contracts/clients";
import { routingRuleCreateSchema, type RoutingRuleCreate, type RoutingRuleCreateInput } from "@agentlab/contracts/integrations";
import { PROPOSAL_MODES } from "@agentlab/contracts/mcp-factory";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { useProducts } from "../../clients/index";
import { useCreateRule, useProductRepositories } from "../api/integrations";
import { MODE_LABELS } from "./labels";

const FIELD = "w-auto";

const DEFAULTS: RoutingRuleCreateInput = {
  customerId: "",
  jiraProjectKey: "",
  triggerLabel: "",
  productId: "",
  repositoryId: "",
  defaultMode: "mcp_custom_tool",
  shouldAutoOpenDraftPr: false,
};

interface Choice {
  readonly id: string;
  readonly label: string;
}

/** A placeholder plus one option per choice. */
function Choices({ choices }: { readonly choices: readonly Choice[] }): ReactElement {
  const { t } = useTranslation();
  return (
    <>
      <option value="">{t("common.select")}</option>
      {choices.map((choice) => (
        <option key={choice.id} value={choice.id}>
          {choice.label}
        </option>
      ))}
    </>
  );
}

/** The rule decides the proposal mode; the API re-checks product, repository and role (016 never opens a PR on its own). */
export function RuleForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateRule();
  const ids = { customer: useId(), project: useId(), label: useId(), product: useId(), repository: useId(), mode: useId() };
  const form = useForm<RoutingRuleCreateInput, unknown, RoutingRuleCreate>({ resolver: zodResolver(routingRuleCreateSchema), defaultValues: DEFAULTS });
  const customerId = form.watch("customerId");
  const productId = form.watch("productId");
  const products = useProducts(customerId).data?.items ?? [];
  const repositories = useProductRepositories(customerId, productId).data?.items ?? [];
  const onSubmit = form.handleSubmit(async (values) => {
    await create
      .mutateAsync(values)
      .then(() => {
        form.reset(DEFAULTS);
      })
      .catch(() => {
        form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
      });
  });
  const { errors } = form.formState;
  const hasFieldError = Object.keys(errors).some((key) => key !== "root");
  return (
    <form aria-label={t("integrations.rules.create")} className="grid max-w-xl grid-cols-2 gap-2" onSubmit={(event) => void onSubmit(event)} noValidate>
      <Label htmlFor={ids.customer}>{t("integrations.fields.customer")}</Label>
      <NativeSelect id={ids.customer} className={FIELD} {...form.register("customerId")}>
        <Choices choices={customers.map((customer) => ({ id: customer.id, label: customer.displayName }))} />
      </NativeSelect>
      <Label htmlFor={ids.project}>{t("integrations.fields.projectKey")}</Label>
      <Input id={ids.project} className={FIELD} {...form.register("jiraProjectKey")} />
      <Label htmlFor={ids.label}>{t("integrations.fields.triggerLabel")}</Label>
      <Input id={ids.label} className={FIELD} {...form.register("triggerLabel")} />
      <Label htmlFor={ids.product}>{t("integrations.fields.product")}</Label>
      <NativeSelect id={ids.product} className={FIELD} {...form.register("productId")}>
        <Choices choices={products.map((product) => ({ id: product.id, label: product.displayName }))} />
      </NativeSelect>
      <Label htmlFor={ids.repository}>{t("integrations.fields.repository")}</Label>
      <NativeSelect id={ids.repository} className={FIELD} {...form.register("repositoryId")}>
        <Choices choices={repositories.map((repository) => ({ id: repository.id, label: repository.gitUrl }))} />
      </NativeSelect>
      <Label htmlFor={ids.mode}>{t("integrations.fields.mode")}</Label>
      <NativeSelect id={ids.mode} className={FIELD} {...form.register("defaultMode")}>
        {PROPOSAL_MODES.map((mode) => (
          <option key={mode} value={mode}>
            {t(MODE_LABELS[mode].i18nKey)}
          </option>
        ))}
      </NativeSelect>
      {hasFieldError ? <p role="alert">{t("form.invalid")}</p> : null}
      {errors.root?.message !== undefined ? <p role="alert">{t(errors.root.message)}</p> : null}
      <Button type="submit" className="col-span-2">
        {t("integrations.rules.create")}
      </Button>
    </form>
  );
}
