import { PROPOSAL_STATUSES, type ProposalStatus } from "@agentlab/contracts/mcp-factory";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Can } from "../../auth/index";
import { useProposalSearch } from "../hooks/use-proposal-search";
import { ProposalDetail } from "./proposal-detail";
import { ProposalForm } from "./proposal-form";
import { ProposalList } from "./proposal-list";
import { PageLayout } from "../../../shared/components/page-layout";
import { HeaderAction } from "../../../shared/components/header-action";

const STATUS_OPTIONS: readonly (ProposalStatus | "")[] = ["", ...PROPOSAL_STATUSES];

/** Fábrica MCP: request a generated tool or product change and follow it through the gates. */
export function McpFactoryPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useProposalSearch("/mcp-factory");
  return (
    <PageLayout title={t("factory.title")} description={t("pages.mcpFactory.description")} actions={<Can I="mcp_factory:crear" a="all"><HeaderAction label={t("actions.newProposal")} targetId="create-proposal" /></Can>}>
      <p>{t("factory.branchPolicy")}</p>
      <Can I="mcp_factory:crear" a="all">
        <div id="create-proposal">
          <ProposalForm onCreated={(proposalId) => { setFilters({ ...filters, proposalId }); }} />
        </div>
      </Can>
      <ProposalList filters={filters} onChange={setFilters} statuses={STATUS_OPTIONS} />
      {filters.proposalId === "" ? null : <ProposalDetail id={filters.proposalId} />}
    </PageLayout>
  );
}
