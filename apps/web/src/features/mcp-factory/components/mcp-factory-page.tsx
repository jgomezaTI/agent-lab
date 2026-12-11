import { PROPOSAL_STATUSES, type ProposalStatus } from "@agentlab/contracts/mcp-factory";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Can } from "../../auth/index";
import { useProposalSearch } from "../hooks/use-proposal-search";
import { ProposalDetail } from "./proposal-detail";
import { ProposalForm } from "./proposal-form";
import { ProposalList } from "./proposal-list";

const STATUS_OPTIONS: readonly (ProposalStatus | "")[] = ["", ...PROPOSAL_STATUSES];

/** Fábrica MCP: request a generated tool or product change and follow it through the gates. */
export function McpFactoryPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useProposalSearch("/mcp-factory");
  return (
    <main className="flex flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">{t("factory.title")}</h1>
      <p>{t("factory.branchPolicy")}</p>
      <Can I="mcp_factory:crear" a="all">
        <ProposalForm onCreated={(proposalId) => { setFilters({ ...filters, proposalId }); }} />
      </Can>
      <ProposalList filters={filters} onChange={setFilters} statuses={STATUS_OPTIONS} />
      {filters.proposalId === "" ? null : <ProposalDetail id={filters.proposalId} />}
    </main>
  );
}
