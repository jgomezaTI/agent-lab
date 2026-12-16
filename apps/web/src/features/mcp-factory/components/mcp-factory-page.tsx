import { PROPOSAL_STATUSES, type ProposalStatus } from "@agentlab/contracts/mcp-factory";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Can } from "../../auth/index";
import { useProposalSearch } from "../hooks/use-proposal-search";
import { ProposalDetail, shortProposalId } from "./proposal-detail";
import { ProposalForm } from "./proposal-form";
import { ProposalList } from "./proposal-list";
import { PageLayout } from "../../../shared/components/page-layout";
import { PageNote } from "../../../shared/components/page-section";
import { MasterDetail } from "../../../shared/components/master-detail";
import { FormDialog } from "../../../shared/components/form-dialog";
import { FormDialogTrigger } from "../../../shared/components/form-dialog-trigger";
import { useFormDialog } from "../../../shared/hooks/use-form-dialog";

const NEW_PROPOSAL = { i18nKey: "actions.newProposal" } as const;
const STATUS_OPTIONS: readonly (ProposalStatus | "")[] = ["", ...PROPOSAL_STATUSES];

/** Fábrica MCP: request a generated tool or product change and follow it through the gates. */
export function McpFactoryPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useProposalSearch("/mcp-factory");
  const create = useFormDialog("proposal");
  return (
    <PageLayout icon="box" title={t("factory.title")} crumb={filters.proposalId === "" ? "" : t("factory.detail.crumb", { id: shortProposalId(filters.proposalId) })} description={t("pages.mcpFactory.description")} actions={<Can I="mcp_factory:crear" a="all"><FormDialogTrigger dialog={create} isFallback>{t(NEW_PROPOSAL.i18nKey)}</FormDialogTrigger></Can>}>
      <PageNote>{t("factory.branchPolicy")}</PageNote>
      <Can I="mcp_factory:crear" a="all">
        <FormDialog dialog={create} title={t(NEW_PROPOSAL.i18nKey)} size="md" entity="proposal">
          <ProposalForm onCreated={(proposalId) => { setFilters({ ...filters, proposalId }); }} />
        </FormDialog>
      </Can>
      <MasterDetail
        label={t("factory.detail.title")}
        list={<ProposalList filters={filters} onChange={setFilters} statuses={STATUS_OPTIONS} />}
        detail={filters.proposalId === "" ? null : <ProposalDetail id={filters.proposalId} />}
        onClose={() => { setFilters({ ...filters, proposalId: "" }); }}
      />
    </PageLayout>
  );
}
