import type { McpToolView } from "@agentlab/contracts/catalog";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Pager } from "../../../shared/components/pager";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { useMcpTools } from "../api/mcp-catalog";
import { useToolSearch } from "../hooks/use-tool-search";
import { KnowledgeServersPanel } from "./knowledge-servers";
import { ToolFilterBar } from "./tool-filters";
import { CATEGORY_LABELS, LIFECYCLE_LABELS, LIFECYCLE_TONES, RISK_LABELS } from "./labels";
import { StatusBadge } from "../../../shared/components/status-badge";
import { Can } from "../../auth/index";
import { PageLayout } from "../../../shared/components/page-layout";
import { CreateTrigger } from "../../../shared/components/create-section";
import { useCreateSection } from "../../../shared/hooks/use-create-section";
import { ListState } from "../../../shared/components/list-state";
import { EmptyState } from "../../../shared/components/empty-state";
import { PageSection } from "../../../shared/components/page-section";

function useToolColumns(): readonly DataColumn<McpToolView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "toolName", header: () => t("mcpCatalog.fields.toolName"), cell: ({ row }) => row.original.toolName },
      { id: "category", header: () => t("mcpCatalog.fields.category"), cell: ({ row }) => t(CATEGORY_LABELS[row.original.category].i18nKey) },
      { id: "riskTier", header: () => t("mcpCatalog.fields.riskTier"), cell: ({ row }) => t(RISK_LABELS[row.original.riskTier].i18nKey) },
      { id: "status", header: () => t("mcpCatalog.fields.status"), cell: ({ row }) => <StatusBadge tone={LIFECYCLE_TONES[row.original.lifecycleStatus]} label={t(LIFECYCLE_LABELS[row.original.lifecycleStatus].i18nKey)} /> },
      {
        id: "compliance",
        header: () => t("mcpCatalog.fields.compliance"),
        cell: ({ row }) => t(row.original.contractCompliance.isCompliant ? "mcpCatalog.compliance.yes" : "mcpCatalog.compliance.no"),
      },
      { id: "source", header: () => t("mcpCatalog.fields.source"), cell: ({ row }) => row.original.sourceFilePath },
    ],
    [t],
  );
}

export function McpToolsPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useToolSearch();
  const section = useCreateSection("create-knowledge-server");
  const columns = useToolColumns();
  const tools = useMcpTools(filters);
  const items = tools.data?.items ?? [];
  return (
    <PageLayout title={t("nav.mcpCatalog")} description={t("pages.mcpTools.description")} actions={<Can I="servidores_mcp:registrar" a="all"><CreateTrigger section={section} label={t("actions.registerKnowledgeServer")} /></Can>}>
      <PageSection>
        <ToolFilterBar filters={filters} onChange={setFilters} />
        <ListState query={tools} isEmpty={items.length === 0} empty={<EmptyState title={t("emptyState.tools")} message={t("mcpCatalog.empty")} />}>
          <DataTable columns={columns} data={items} rowId={(tool) => tool.id} />
        </ListState>
        <Pager
          page={filters.page}
          pageSize={tools.data?.pageSize ?? 1}
          total={tools.data?.total ?? 0}
          onPage={(page) => { setFilters({ ...filters, page }); }}
        />
      </PageSection>
      <KnowledgeServersPanel section={section} />
    </PageLayout>
  );
}
