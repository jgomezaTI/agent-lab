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
import { PageLayout } from "../../../shared/components/page-layout";
import { useCreateSection } from "../../../shared/hooks/use-create-section";
import { ListState } from "../../../shared/components/list-state";
import { EmptyState } from "../../../shared/components/empty-state";
import { ListBlock, PageSection } from "../../../shared/components/page-section";
import { FilteredEmptyState } from "../../../shared/components/filtered-empty-state";

/** Category is secondary and the source path truncates at 12 rem, so the table fits 1280 px with the longest risk and status labels (021 review B4). */
function useToolColumns(): readonly DataColumn<McpToolView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "toolName", header: () => t("mcpCatalog.fields.toolName"), meta: { isMain: true }, cell: ({ row }) => row.original.toolName },
      { id: "category", header: () => t("mcpCatalog.fields.category"), meta: { priority: "secondary" }, cell: ({ row }) => t(CATEGORY_LABELS[row.original.category].i18nKey) },
      { id: "riskTier", header: () => t("mcpCatalog.fields.riskTier"), cell: ({ row }) => t(RISK_LABELS[row.original.riskTier].i18nKey) },
      { id: "status", header: () => t("mcpCatalog.fields.status"), cell: ({ row }) => <StatusBadge tone={LIFECYCLE_TONES[row.original.lifecycleStatus]} label={t(LIFECYCLE_LABELS[row.original.lifecycleStatus].i18nKey)} /> },
      {
        id: "compliance",
        header: () => t("mcpCatalog.fields.compliance"),
        cell: ({ row }) => t(row.original.contractCompliance.isCompliant ? "mcpCatalog.compliance.yes" : "mcpCatalog.compliance.no"),
      },
      { id: "source", header: () => t("mcpCatalog.fields.source"), meta: { priority: "secondary" }, cell: ({ row }) => <span className="block max-w-48 truncate" title={row.original.sourceFilePath}>{row.original.sourceFilePath}</span> },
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
  const isFiltered = filters.customerId !== "" || filters.lifecycleStatus !== "" || filters.compliant !== "";
  return (
    <PageLayout icon="grid" title={t("nav.mcpCatalog")} description={t("pages.mcpTools.description")}>
      <PageSection>
        <ListBlock toolbar={<ToolFilterBar filters={filters} onChange={setFilters} />}>
          <ListState query={tools} isEmpty={items.length === 0} empty={isFiltered ? <FilteredEmptyState onClear={() => { setFilters({ ...filters, page: 1, customerId: "", lifecycleStatus: "", compliant: "" }); }} /> : <EmptyState title={t("mcpCatalog.emptyTitle")} description={t("mcpCatalog.empty")} />}>
            <DataTable columns={columns} data={items} rowId={(tool) => tool.id} caption={t("nav.mcpCatalog")} />
          </ListState>
          <Pager
            page={filters.page}
            pageSize={tools.data?.pageSize ?? 1}
            total={tools.data?.total ?? 0}
            onPage={(page) => { setFilters({ ...filters, page }); }}
          />
        </ListBlock>
      </PageSection>
      <KnowledgeServersPanel section={section} />
    </PageLayout>
  );
}
