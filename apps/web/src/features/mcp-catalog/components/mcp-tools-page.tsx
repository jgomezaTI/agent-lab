import type { McpToolView } from "@agentlab/contracts/catalog";
import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Pager } from "../../../shared/components/pager";
import { useMcpTools, type ToolFilters } from "../api/mcp-catalog";
import { ToolFilterBar } from "./tool-filters";
import { CATEGORY_LABELS, LIFECYCLE_LABELS, RISK_LABELS } from "./labels";

const INITIAL: ToolFilters = { page: 1, customerId: "", lifecycleStatus: "", compliant: "" };

function ToolTable({ items }: { readonly items: readonly McpToolView[] }): ReactElement {
  const { t } = useTranslation();
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">{t("mcpCatalog.fields.toolName")}</th>
          <th scope="col">{t("mcpCatalog.fields.category")}</th>
          <th scope="col">{t("mcpCatalog.fields.riskTier")}</th>
          <th scope="col">{t("mcpCatalog.fields.status")}</th>
          <th scope="col">{t("mcpCatalog.fields.compliance")}</th>
          <th scope="col">{t("mcpCatalog.fields.source")}</th>
        </tr>
      </thead>
      <tbody>
        {items.map((tool) => (
          <tr key={tool.id}>
            <td>{tool.toolName}</td>
            <td>{t(CATEGORY_LABELS[tool.category].i18nKey)}</td>
            <td>{t(RISK_LABELS[tool.riskTier].i18nKey)}</td>
            <td>{t(LIFECYCLE_LABELS[tool.lifecycleStatus].i18nKey)}</td>
            <td>{t(tool.contractCompliance.isCompliant ? "mcpCatalog.compliance.yes" : "mcpCatalog.compliance.no")}</td>
            <td>{tool.sourceFilePath}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function McpToolsPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<ToolFilters>(INITIAL);
  const tools = useMcpTools(filters);
  const items = tools.data?.items ?? [];
  return (
    <main className="flex flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">{t("nav.mcpCatalog")}</h1>
      <ToolFilterBar filters={filters} onChange={setFilters} />
      {items.length === 0 && !tools.isPending ? <p>{t("mcpCatalog.empty")}</p> : null}
      {items.length > 0 ? <ToolTable items={items} /> : null}
      <Pager
        page={filters.page}
        pageSize={tools.data?.pageSize ?? 1}
        total={tools.data?.total ?? 0}
        onPage={(page) => { setFilters({ ...filters, page }); }}
      />
    </main>
  );
}
