import type { ProposalStatus } from "@agentlab/contracts/mcp-factory";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ProposalDetail, ProposalList, useProposalSearch } from "../../mcp-factory/index";
import { DecisionPanel } from "./decision-panel";

const QUEUE_EMPTY = { i18nKey: "prGovernance.empty" } as const;
const QUEUE: readonly ProposalStatus[] = ["pending_approval", "approved", "pr_open", "rejected"];

/** Aprobaciones y PR: second-person review of generated proposals, then the draft PR to testing. */
export function ApprovalsPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useProposalSearch("/approvals", "pending_approval");
  return (
    <main className="flex flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">{t("prGovernance.title")}</h1>
      <p>{t("factory.branchPolicy")}</p>
      <ProposalList filters={filters} onChange={setFilters} statuses={QUEUE} empty={QUEUE_EMPTY} />
      {filters.proposalId === "" ? null : <ProposalDetail id={filters.proposalId} actions={(proposal) => <DecisionPanel proposal={proposal} />} />}
    </main>
  );
}
