import type { ProposalDetailView, ProposalStatus } from "@agentlab/contracts/mcp-factory";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ProposalDetail, ProposalList, shortProposalId, useProposalSearch } from "../../mcp-factory/index";
import { DecisionPanel } from "./decision-panel";
import { MasterDetail } from "../../../shared/components/master-detail";
import { PageLayout } from "../../../shared/components/page-layout";
import { PageNote } from "../../../shared/components/page-section";

/** "Decisión" stays visible at the bottom of the panel while the diff scrolls (spec 019 FR-012). */
function DecisionBar({ proposal }: { readonly proposal: ProposalDetailView }): ReactElement {
  const { t } = useTranslation();
  return (
    <section aria-label={t("prGovernance.decisionTitle")} className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-card py-3">
      <h3 className="font-semibold">{t("prGovernance.decisionTitle")}</h3>
      <DecisionPanel proposal={proposal} />
    </section>
  );
}

const QUEUE_EMPTY = { i18nKey: "prGovernance.empty", title: { i18nKey: "emptyState.approvals" } } as const;
const QUEUE: readonly ProposalStatus[] = ["pending_approval", "approved", "pr_open", "rejected"];

/** Aprobaciones y PR: second-person review of generated proposals, then the draft PR to testing. */
export function ApprovalsPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useProposalSearch("/approvals", "pending_approval");
  return (
    <PageLayout title={t("prGovernance.title")} crumb={filters.proposalId === "" ? "" : t("factory.detail.crumb", { id: shortProposalId(filters.proposalId) })} description={t("pages.approvals.description")}>
      <PageNote>{t("factory.branchPolicy")}</PageNote>
      <MasterDetail
        label={t("factory.detail.title")}
        list={<ProposalList filters={filters} onChange={setFilters} statuses={QUEUE} empty={QUEUE_EMPTY} />}
        detail={filters.proposalId === "" ? null : <ProposalDetail id={filters.proposalId} actions={(proposal) => <DecisionBar proposal={proposal} />} />}
        onClose={() => { setFilters({ ...filters, proposalId: "" }); }}
      />
    </PageLayout>
  );
}
