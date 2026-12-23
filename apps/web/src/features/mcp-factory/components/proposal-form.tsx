import { RISK_TIERS } from "@agentlab/contracts/catalog";
import type { RepositoryView } from "@agentlab/contracts/clients";
import { PROPOSAL_MODES, proposalCreateSchema, type ProposalCreate, type ProposalCreateInput, type ProposalMode } from "@agentlab/contracts/mcp-factory";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { Input, NativeSelect, Textarea } from "../../../shared/components/form-fields";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { isCtrlEnter, useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { useCustomers, useProducts, useRepositories } from "../../clients/index";
import { useCreateProposal } from "../api/mcp-factory";
import { MODE_LABELS, RISK_LABELS } from "./labels";

const SELECT = "common.select";

type Form = UseFormReturn<ProposalCreateInput, unknown, ProposalCreate>;

const ROLE_BY_MODE: Readonly<Record<ProposalMode, RepositoryView["repoRole"]>> = {
  mcp_custom_tool: "mcp_server",
  product_repo_change: "product_app",
};

const FIELDS = ["customerId", "productId", "mode", "repositoryId", "toolName", "riskTier", "prompt"] as const;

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
  const { errors } = form.formState;
  const customerError = resolveFieldError(t, errors.customerId, VALIDATION_KEYS.selectRequired.i18nKey);
  const productError = resolveFieldError(t, errors.productId, VALIDATION_KEYS.selectRequired.i18nKey);
  const repoError = resolveFieldError(t, errors.repositoryId, VALIDATION_KEYS.selectRequired.i18nKey);
  return (
    <>
      <FieldShell id={ids.customer} label={t("repos.fields.customer")} error={customerError}>
        <NativeSelect {...fieldControlProps(ids.customer, { hasError: customerError !== undefined })} {...form.register("customerId")}>
          <option value="">{t(SELECT)}</option>
          {(customers.data?.items ?? []).map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.displayName}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
      <FieldShell id={ids.product} label={t("repos.fields.product")} error={productError}>
        <NativeSelect {...fieldControlProps(ids.product, { hasError: productError !== undefined })} {...form.register("productId")}>
          <option value="">{t(SELECT)}</option>
          {(products.data?.items ?? []).map((product) => (
            <option key={product.id} value={product.id}>
              {product.displayName}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
      <FieldShell id={ids.mode} label={t("factory.mode.label")}>
        <NativeSelect id={ids.mode} {...form.register("mode")}>
          {PROPOSAL_MODES.map((item) => (
            <option key={item} value={item}>
              {t(MODE_LABELS[item].i18nKey)}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
      <FieldShell id={ids.repository} label={t("factory.fields.repository")} error={repoError}>
        <NativeSelect {...fieldControlProps(ids.repository, { hasError: repoError !== undefined })} {...form.register("repositoryId")}>
          <option value="">{t(SELECT)}</option>
          {repositories.map((repo) => (
            <option key={repo.id} value={repo.id}>
              {repo.gitUrl}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
    </>
  );
}

function ChangeFields({ form }: { readonly form: Form }): ReactElement {
  const { t } = useTranslation();
  const ids = { tool: useId(), risk: useId(), prompt: useId() };
  const isTool = form.watch("mode") === "mcp_custom_tool";
  const { errors } = form.formState;
  const toolError = resolveFieldError(t, errors.toolName, "validation.toolName");
  const promptError = resolveFieldError(t, errors.prompt, "validation.prompt");
  return (
    <>
      {isTool ? (
        <FieldShell id={ids.tool} label={t("factory.fields.toolName")} hint={t("factory.hint.toolName")} error={toolError}>
          <Input
            {...fieldControlProps(ids.tool, { hasHint: true, hasError: toolError !== undefined })}
            {...form.register("toolName", { setValueAs: (value: string) => (value === "" ? undefined : value) })}
          />
        </FieldShell>
      ) : null}
      <FieldShell id={ids.risk} label={t("factory.fields.riskTier")}>
        <NativeSelect id={ids.risk} {...form.register("riskTier")}>
          {RISK_TIERS.map((tier) => (
            <option key={tier} value={tier}>
              {t(RISK_LABELS[tier].i18nKey)}
            </option>
          ))}
        </NativeSelect>
      </FieldShell>
      <FieldShell id={ids.prompt} label={t("factory.fields.prompt")} error={promptError}>
        <Textarea
          rows={4}
          {...fieldControlProps(ids.prompt, { hasError: promptError !== undefined })}
          {...form.register("prompt")}
          onKeyDown={(event) => {
            if (!isCtrlEnter(event)) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
        />
      </FieldShell>
    </>
  );
}

const DEFAULTS: ProposalCreateInput = { customerId: "", productId: "", repositoryId: "", mode: "mcp_custom_tool", riskTier: "read_only", prompt: "" };

function translateProposalFieldError(path: string): string {
  if (path === "toolName") return "validation.toolName";
  if (path === "prompt") return "validation.prompt";
  return VALIDATION_KEYS.selectRequired.i18nKey;
}

/** F9 "Nueva propuesta" (spec 022 FR-026, spec 026 FR-008..015). */
export function ProposalForm({ onCreated }: { readonly onCreated: (id: string) => void }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateProposal();
  const form: Form = useForm<ProposalCreateInput, unknown, ProposalCreate>({
    resolver: zodResolver(proposalCreateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: DEFAULTS,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, {
    defaults: DEFAULTS,
    fieldNames: FIELDS,
    translateFieldError: (err) => translateProposalFieldError(err.path),
    onSaved: (accepted: { readonly id: string }) => {
      onCreated(accepted.id);
    },
  });
  const rootMessage = form.formState.errors.root?.message;
  return (
    <ModalForm aria-label={t("factory.actions.generate")} onSubmit={onSubmit}>
      <FormBody>
        <TargetFields form={form} />
        <ChangeFields form={form} />
        <FieldError message={rootMessage !== undefined ? t(rootMessage) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("factory.actions.generate")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}
