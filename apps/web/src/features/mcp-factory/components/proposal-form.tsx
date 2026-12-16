import { RISK_TIERS } from "@agentlab/contracts/catalog";
import type { RepositoryView } from "@agentlab/contracts/clients";
import { PROPOSAL_MODES, proposalCreateSchema, type ProposalCreate, type ProposalCreateInput, type ProposalMode } from "@agentlab/contracts/mcp-factory";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Input, Label, NativeSelect, Textarea } from "../../../shared/components/form-fields";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { useCustomers, useProducts, useRepositories } from "../../clients/index";
import { useCreateProposal } from "../api/mcp-factory";
import { MODE_LABELS, RISK_LABELS } from "./labels";
import { useAnnounceCreated } from "../../../shared/hooks/use-create-section";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { FormActions } from "../../../shared/components/form-actions";

const SELECT = "common.select";

type Form = UseFormReturn<ProposalCreateInput, unknown, ProposalCreate>;

const ROLE_BY_MODE: Readonly<Record<ProposalMode, RepositoryView["repoRole"]>> = {
  mcp_custom_tool: "mcp_server",
  product_repo_change: "product_app",
};

/** Repositories of the chosen customer whose role matches the mode (the API re-checks: 422 `repositoryRole`). */
export function eligibleRepositories(repositories: readonly RepositoryView[], customerId: string, mode: ProposalMode): readonly RepositoryView[] {
  return repositories.filter((repo) => repo.customerId === customerId && repo.repoRole === ROLE_BY_MODE[mode]);
}

function TargetFields({ form }: { readonly form: Form }): ReactElement {
  const { t } = useTranslation();
  const ids = { customer: useId(), product: useId(), repository: useId(), mode: useId() };
  const customerId = form.watch("customerId");
  const mode = form.watch("mode");
  const customers = useCustomers();
  const products = useProducts(customerId);
  const repositories = eligibleRepositories(useRepositories(1).data?.items ?? [], customerId, mode);
  return (
    <>
      <Label htmlFor={ids.customer}>{t("repos.fields.customer")}</Label>
      <NativeSelect id={ids.customer} {...form.register("customerId")}>
        <option value="">{t(SELECT)}</option>
        {(customers.data?.items ?? []).map((customer) => <option key={customer.id} value={customer.id}>{customer.displayName}</option>)}
      </NativeSelect>
      <Label htmlFor={ids.product}>{t("repos.fields.product")}</Label>
      <NativeSelect id={ids.product} {...form.register("productId")}>
        <option value="">{t(SELECT)}</option>
        {(products.data?.items ?? []).map((product) => <option key={product.id} value={product.id}>{product.displayName}</option>)}
      </NativeSelect>
      <Label htmlFor={ids.mode}>{t("factory.mode.label")}</Label>
      <NativeSelect id={ids.mode} {...form.register("mode")}>
        {PROPOSAL_MODES.map((item) => <option key={item} value={item}>{t(MODE_LABELS[item].i18nKey)}</option>)}
      </NativeSelect>
      <Label htmlFor={ids.repository}>{t("factory.fields.repository")}</Label>
      <NativeSelect id={ids.repository} {...form.register("repositoryId")}>
        <option value="">{t(SELECT)}</option>
        {repositories.map((repo) => <option key={repo.id} value={repo.id}>{repo.gitUrl}</option>)}
      </NativeSelect>
    </>
  );
}

function ChangeFields({ form }: { readonly form: Form }): ReactElement {
  const { t } = useTranslation();
  const ids = { tool: useId(), risk: useId(), prompt: useId() };
  const isTool = form.watch("mode") === "mcp_custom_tool";
  return (
    <>
      {isTool ? <Label htmlFor={ids.tool}>{t("factory.fields.toolName")}</Label> : null}
      {isTool ? (
        <Input id={ids.tool} {...form.register("toolName", { setValueAs: (value: string) => (value === "" ? undefined : value) })} />
      ) : null}
      <Label htmlFor={ids.risk}>{t("factory.fields.riskTier")}</Label>
      <NativeSelect id={ids.risk} {...form.register("riskTier")}>
        {RISK_TIERS.map((tier) => <option key={tier} value={tier}>{t(RISK_LABELS[tier].i18nKey)}</option>)}
      </NativeSelect>
      <Label htmlFor={ids.prompt}>{t("factory.fields.prompt")}</Label>
      <Textarea id={ids.prompt} rows={4} {...form.register("prompt")} />
    </>
  );
}

const DEFAULTS: ProposalCreateInput = { customerId: "", productId: "", repositoryId: "", mode: "mcp_custom_tool", riskTier: "read_only", prompt: "" };

/** Requests a generated change (202). The proposal then appears in the list while it is generated. */
export function ProposalForm({ onCreated }: { readonly onCreated: (id: string) => void }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateProposal();
  const form: Form = useForm<ProposalCreateInput, unknown, ProposalCreate>({ resolver: zodResolver(proposalCreateSchema), defaultValues: DEFAULTS });
  const announce = useAnnounceCreated();
  const failed = useFailureToast();
  const accept = (accepted: { readonly id: string }): void => {
    form.reset(DEFAULTS);
    announce();
    onCreated(accepted.id);
  };
  const fail = (error: unknown): void => {
    form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
    failed(error);
  };
  const onSubmit = form.handleSubmit(async (values) => {
    await create.mutateAsync(values).then(accept, fail);
  });
  const { errors } = form.formState;
  const hasFieldError = Object.keys(errors).filter((key) => key !== "root").length > 0;
  return (
    <form aria-label={t("factory.actions.generate")} className="form-stack" onSubmit={(event) => void onSubmit(event)} noValidate>
      <TargetFields form={form} />
      <ChangeFields form={form} />
      {hasFieldError ? <p role="alert">{t("form.invalid")}</p> : null}
      {errors.root?.message === undefined ? null : <p role="alert">{t(errors.root.message)}</p>}
      <FormActions>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {t("factory.actions.generate")}
        </Button>
      </FormActions>
    </form>
  );
}
