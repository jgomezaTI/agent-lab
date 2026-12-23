import type { ProposalDetailView } from "@agentlab/contracts/mcp-factory";
import { decisionSchema, type Decision } from "@agentlab/contracts/pr-governance";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "../../../shared/components/confirm-action";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { Input } from "../../../shared/components/form-fields";
import { problemKey } from "../../../shared/components/problem-message";
import { useAfterClose } from "../../../shared/hooks/use-after-close";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { useToast } from "../../../shared/hooks/use-toast";
import { usePermission, useSession } from "../../auth/index";
import { useDecide, usePublish, type DecisionOutcome } from "../api/pr-governance";

const APPROVED = { i18nKey: "toast.approved" } as const;
const REJECTED = { i18nKey: "toast.rejected" } as const;

function useDecisionToast(): (error: unknown, title: string) => void {
  const toast = useToast();
  const failed = useFailureToast();
  return (error, title) => {
    if (error === null) toast.success(title);
    else failed(error);
  };
}

function DecisionForm({ proposalId }: { readonly proposalId: string }): ReactElement {
  const { t } = useTranslation();
  const reasonId = useId();
  const decide = useDecide();
  const [rejection, setRejection] = useState<Decision | null>(null);
  const form = useForm<Decision>({
    resolver: zodResolver(decisionSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true, defaultValues: { reason: "" },
  });
  const report = useDecisionToast();
  const afterClose = useAfterClose();
  const send = (outcome: DecisionOutcome, decision: Decision): Promise<unknown> =>
    decide.mutateAsync({ id: proposalId, outcome, decision }).then(
      () => null,
      (error: unknown) => {
        form.setError("root", { message: problemKey(error) });
        return error;
      },
    );
  const approve = form.handleSubmit(async (decision) => {
    report(await send("approve", decision), t(APPROVED.i18nKey));
  });
  const reject = (decision: Decision): Promise<void> =>
    send("reject", decision).then((error) => {
      afterClose.arm(() => {
        report(error, t(REJECTED.i18nKey));
      });
    });
  const askReject = form.handleSubmit((decision) => {
    setRejection(decision);
  });
  const { errors } = form.formState;
  const reasonError = errors.reason !== undefined ? t("prGovernance.validation.reasonRequired") : undefined;
  return (
    <form aria-label={t("prGovernance.dialog.approveTitle")} className="flex flex-col gap-2" noValidate onSubmit={(event) => { event.preventDefault(); }}>
      <FieldShell id={reasonId} label={t("prGovernance.fields.reason")} error={reasonError}>
        <Input {...fieldControlProps(reasonId, { hasError: reasonError !== undefined })} {...form.register("reason")} />
      </FieldShell>
      <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      <div className="flex gap-2">
        <Button type="button" onClick={(event) => void approve(event)}>{t("prGovernance.actions.approve")}</Button>
        <Button type="button" variant="outline" onClick={(event) => void askReject(event)}>{t("prGovernance.actions.reject")}</Button>
      </div>
      <ConfirmDialog
        isOpen={rejection !== null}
        onOpenChange={(isNextOpen) => { if (isNextOpen) return; setRejection(null); afterClose.flush(); }}
        title={t("prGovernance.confirmReject.title")}
        description={t("prGovernance.confirmReject.description")}
        confirmLabel={t("prGovernance.confirmReject.confirm")}
        isPending={decide.isPending}
        onConfirm={() => (rejection === null ? Promise.resolve() : reject(rejection))}
      />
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
      {publish.isError ? <p role="alert">{t(problemKey(publish.error))}</p> : null}
    </div>
  );
}

function PendingDecision({ proposal }: { readonly proposal: ProposalDetailView }): ReactElement | null {
  const { t } = useTranslation();
  const actor = useSession().data?.sub;
  if (actor === undefined) return null;
  if (actor === proposal.requestedById) return <p>{t("prGovernance.fourEyes")}</p>;
  return <DecisionForm proposalId={proposal.id} />;
}

export function DecisionPanel({ proposal }: { readonly proposal: ProposalDetailView }): ReactElement | null {
  const canApprove = usePermission("mcp_factory:aprobar");
  const canPublish = usePermission("mcp_factory:publicar");
  if (proposal.status === "pending_approval" && canApprove) return <PendingDecision proposal={proposal} />;
  if (proposal.status === "approved" && canPublish) return <PublishButton proposalId={proposal.id} />;
  return null;
}
