import { activityTypeFilter } from "@agentlab/contracts/audit";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Can } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { exportHref, type ActivityFilters } from "../api/audit";
import { FilterBar } from "../../../shared/components/filter-bar";
import { Button } from "@agentlab/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@agentlab/ui/components/dropdown-menu";

export function ActivityFilterBar({ filters, onChange }: { readonly filters: ActivityFilters; readonly onChange: (next: ActivityFilters) => void }): ReactElement {
  const { t } = useTranslation();
  const customers = useCustomers();
  return (
    <FilterBar
      fields={[
        { id: "eventKey", label: t("audit.fields.type"), value: filters.eventKey, options: activityTypeFilter().map((option) => ({ value: option.key, label: t(option.i18nKey) })) },
        { id: "customerId", label: t("repos.fields.customer"), value: filters.customerId, options: (customers.data?.items ?? []).map((customer) => ({ value: customer.id, label: customer.displayName })) },
      ]}
      onChange={(id, value) => { onChange(id === "eventKey" ? { ...filters, page: 1, eventKey: value } : { ...filters, page: 1, customerId: value }); }}
      onClear={() => { onChange({ ...filters, page: 1, eventKey: "", customerId: "" }); }}
    />
  );
}

/** One "Exportar" menu with CSV and JSONL, same filters and permission as the two links it replaces (spec 020 FR-018). */
export function ActivityExportLinks({ filters }: { readonly filters: ActivityFilters }): ReactElement {
  const { t } = useTranslation();
  return (
    <Can I="auditoria:exportar" a="all">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline">
            {t("audit.actions.export")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <a href={exportHref("csv", filters)} download>
              {t("audit.actions.exportCsv")}
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={exportHref("jsonl", filters)} download>
              {t("audit.actions.exportJsonl")}
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Can>
  );
}
