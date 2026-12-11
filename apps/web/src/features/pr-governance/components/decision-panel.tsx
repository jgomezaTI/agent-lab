import type { ProposalDetailView } from "@agentlab/contracts/mcp-factory";
import { decisionSchema, type Decision } from "@agentlab/contracts/pr-governance";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Input, Label } from "../../../shared/components/form-fields";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { usePermission, useSession } from "../../auth/index";
import { useDecide, usePublish, type DecisionOutcome } from "../api/pr-governance";

function DecisionForm({ proposalId }: { readonly proposalId: string }): ReactElement {
  const { t } = useTranslation();
  const reasonId = useId();
  const decide = useDecide();
  const form = useForm<Decision>({ resolver: zodResolver(decisionSchema), defaultValues: { reason: "" } });
  const submit = (outcome: DecisionOutcome) =>
    form.handleSubmit(async (decision) => {
      await decide.mutateAsync({ id: proposalId, outcome, decision }).catch(() => {
        form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
      });
    });
  const { errors } = form.formState;
  return (
    <form aria-label={t("prGovernance.dialog.approveTitle")} className="flex flex-col gap-2" noValidate onSubmit={(event) => { event.preventDefault(); }}>
      <Label htmlFor={reasonId}>{t("prGovernance.fields.reason")}</Label>
      <Input id={reasonId} {...form.register("reason")} />
      {errors.reason === undefined ? null : <p role="alert">{t("prGovernance.validation.reasonRequired")}</p>}
      {errors.root?.message === undefined ? null : <p role="alert">{t(errors.root.message)}</p>}
      <div className="flex gap-2">
        <Button type="button" onClick={(event) => void submit("approve")(event)}>{t("prGovernance.actions.approve")}</Button>
        <Button type="button" variant="outline" onClick={(event) => void submit("reject")(event)}>{t("prGovernance.actions.reject")}</Button>
      </div>
    </form>
  );
}

function PublishButton({ proposalId }: { readonly proposalId: string }): ReactElement {
  const { t } = useTranslation();
  const publish = usePublish();
  return (
    <div className="flex flex-col gap-2">
      <Button type="button" disabled={publish.isPending} onClick={() => { publish.mutate(proposalId); }}>
        {t("prGovernance.actions.openPr")}
      </Button>
      {publish.isError ? <p role="alert">{t(FORM_MESSAGES.saveFailed.i18nKey)}</p> : null}
    </div>
  );
}

/** Four eyes: the requester never gets the decision form, only who must decide. */
function PendingDecision({ proposal }: { readonly proposal: ProposalDetailView }): ReactElement | null {
  const { t } = useTranslation();
  const actor = useSession().data?.sub;
  if (actor === undefined) return null;
  if (actor === proposal.requestedById) return <p>{t("prGovernance.fourEyes")}</p>;
  return <DecisionForm proposalId={proposal.id} />;
}

/** Actions allowed by the proposal state and the user's permissions; the API enforces both again. */
export function DecisionPanel({ proposal }: { readonly proposal: ProposalDetailView }): ReactElement | null {
  const canApprove = usePermission("mcp_factory:aprobar");
  const canPublish = usePermission("mcp_factory:publicar");
  if (proposal.status === "pending_approval" && canApprove) return <PendingDecision proposal={proposal} />;
  if (proposal.status === "approved" && canPublish) return <PublishButton proposalId={proposal.id} />;
  return null;
}
