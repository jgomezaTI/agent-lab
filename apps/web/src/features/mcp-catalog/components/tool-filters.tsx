import { LIFECYCLE_STATUSES, type LifecycleStatus } from "@agentlab/contracts/catalog";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useCustomers } from "../../clients/index";
import type { ToolFilters } from "../api/mcp-catalog";
import { LIFECYCLE_LABELS } from "./labels";
import { FilterBar } from "../../../shared/components/filter-bar";

const ALL = "";

function isLifecycle(value: string): value is LifecycleStatus {
  return (LIFECYCLE_STATUSES as readonly string[]).includes(value);
}

export function complianceOf(value: string): ToolFilters["compliant"] {
  if (value === "true" || value === "false") return value;
  return ALL;
}

export function lifecycleOf(value: string): ToolFilters["lifecycleStatus"] {
  return isLifecycle(value) ? value : ALL;
}

/** Cliente, Estado and Contrato MAS in the shared toolbar (spec 020 FR-003): label above, 36 px selects, one axis. */
export function ToolFilterBar({ filters, onChange }: { readonly filters: ToolFilters; readonly onChange: (next: ToolFilters) => void }): ReactElement {
  const { t } = useTranslation();
  const customers = useCustomers();
  return (
    <FilterBar
      fields={[
        { id: "customerId", label: t("repos.fields.customer"), value: filters.customerId, options: (customers.data?.items ?? []).map((customer) => ({ value: customer.id, label: customer.displayName })) },
        { id: "lifecycleStatus", label: t("mcpCatalog.fields.status"), value: filters.lifecycleStatus, options: LIFECYCLE_STATUSES.map((status) => ({ value: status, label: t(LIFECYCLE_LABELS[status].i18nKey) })) },
        { id: "compliant", label: t("mcpCatalog.fields.compliance"), value: filters.compliant, options: [{ value: "true", label: t("mcpCatalog.compliance.yes") }, { value: "false", label: t("mcpCatalog.compliance.no") }] },
      ]}
      onChange={(id, value) => {
        if (id === "customerId") onChange({ ...filters, page: 1, customerId: value });
        else if (id === "lifecycleStatus") onChange({ ...filters, page: 1, lifecycleStatus: lifecycleOf(value) });
        else onChange({ ...filters, page: 1, compliant: complianceOf(value) });
      }}
      onClear={() => { onChange({ ...filters, page: 1, customerId: ALL, lifecycleStatus: ALL, compliant: ALL }); }}
    />
  );
}
