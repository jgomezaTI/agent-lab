import type { ProposalStatus } from "@agentlab/contracts/mcp-factory";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ProposalDetail, ProposalList, useProposalSearch } from "../../mcp-factory/index";
import { DecisionPanel } from "./decision-panel";
import { MasterDetail } from "../../../shared/components/master-detail";
import { PageLayout } from "../../../shared/components/page-layout";

const QUEUE_EMPTY = { i18nKey: "prGovernance.empty" } as const;
const QUEUE: readonly ProposalStatus[] = ["pending_approval", "approved", "pr_open", "rejected"];

/** Aprobaciones y PR: second-person review of generated proposals, then the draft PR to testing. */
export function ApprovalsPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useProposalSearch("/approvals", "pending_approval");
  return (
    <PageLayout title={t("prGovernance.title")} description={t("pages.approvals.description")}>
      <p>{t("factory.branchPolicy")}</p>
      <MasterDetail
        label={t("factory.detail.title")}
        list={<ProposalList filters={filters} onChange={setFilters} statuses={QUEUE} empty={QUEUE_EMPTY} />}
        detail={filters.proposalId === "" ? null : <ProposalDetail id={filters.proposalId} actions={(proposal) => <DecisionPanel proposal={proposal} />} />}
        onClose={() => { setFilters({ ...filters, proposalId: "" }); }}
      />
    </PageLayout>
  );
}
