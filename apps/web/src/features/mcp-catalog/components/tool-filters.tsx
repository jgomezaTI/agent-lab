import { LIFECYCLE_STATUSES, type LifecycleStatus } from "@agentlab/contracts/catalog";
import { Label } from "@agentlab/ui/components/label";
import { NativeSelect } from "@agentlab/ui/components/native-select";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useCustomers } from "../../clients/index";
import type { ToolFilters } from "../api/mcp-catalog";
import { LIFECYCLE_LABELS } from "./labels";

const ALL = "";
const ALL_LABEL = "common.all";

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

export function ToolFilterBar({ filters, onChange }: { readonly filters: ToolFilters; readonly onChange: (next: ToolFilters) => void }): ReactElement {
  const { t } = useTranslation();
  const ids = { customer: useId(), status: useId(), compliance: useId() };
  const customers = useCustomers();
  return (
    <div className="flex flex-wrap gap-2">
      <Label htmlFor={ids.customer}>{t("repos.fields.customer")}</Label>
      <NativeSelect id={ids.customer} className="w-auto" value={filters.customerId} onChange={(event) => { onChange({ ...filters, page: 1, customerId: event.target.value }); }}>
        <option value={ALL}>{t(ALL_LABEL)}</option>
        {(customers.data?.items ?? []).map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.displayName}
          </option>
        ))}
      </NativeSelect>
      <Label htmlFor={ids.status}>{t("mcpCatalog.fields.status")}</Label>
      <NativeSelect id={ids.status} className="w-auto" value={filters.lifecycleStatus} onChange={(event) => { onChange({ ...filters, page: 1, lifecycleStatus: lifecycleOf(event.target.value) }); }}>
        <option value={ALL}>{t(ALL_LABEL)}</option>
        {LIFECYCLE_STATUSES.map((status) => (
          <option key={status} value={status}>
            {t(LIFECYCLE_LABELS[status].i18nKey)}
          </option>
        ))}
      </NativeSelect>
      <Label htmlFor={ids.compliance}>{t("mcpCatalog.fields.compliance")}</Label>
      <NativeSelect id={ids.compliance} className="w-auto" value={filters.compliant} onChange={(event) => { onChange({ ...filters, page: 1, compliant: complianceOf(event.target.value) }); }}>
        <option value={ALL}>{t(ALL_LABEL)}</option>
        <option value="true">{t("mcpCatalog.compliance.yes")}</option>
        <option value="false">{t("mcpCatalog.compliance.no")}</option>
      </NativeSelect>
    </div>
  );
}
