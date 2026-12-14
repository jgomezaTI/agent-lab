import { activityTypeFilter } from "@agentlab/contracts/audit";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Can } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { exportHref, type ActivityFilters } from "../api/audit";
import { Label, NativeSelect } from "../../../shared/components/form-fields";
import { Button } from "@agentlab/ui/components/button";

export function ActivityFilterBar({ filters, onChange }: { readonly filters: ActivityFilters; readonly onChange: (next: ActivityFilters) => void }): ReactElement {
  const { t } = useTranslation();
  const ids = { type: useId(), customer: useId() };
  const customers = useCustomers();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label htmlFor={ids.type}>{t("audit.fields.type")}</Label>
      <NativeSelect id={ids.type} className="w-auto" value={filters.eventKey} onChange={(event) => { onChange({ ...filters, page: 1, eventKey: event.target.value }); }}>
        <option value="">{t("common.all")}</option>
        {activityTypeFilter().map((option) => (
          <option key={option.key} value={option.key}>
            {t(option.i18nKey)}
          </option>
        ))}
      </NativeSelect>
      <Label htmlFor={ids.customer}>{t("repos.fields.customer")}</Label>
      <NativeSelect id={ids.customer} className="w-auto" value={filters.customerId} onChange={(event) => { onChange({ ...filters, page: 1, customerId: event.target.value }); }}>
        <option value="">{t("common.all")}</option>
        {(customers.data?.items ?? []).map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.displayName}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** Secondary header actions of Actividad (spec 018 FR-007): the existing export links, same filters. */
export function ActivityExportLinks({ filters }: { readonly filters: ActivityFilters }): ReactElement {
  const { t } = useTranslation();
  return (
    <Can I="auditoria:exportar" a="all">
      <Button asChild variant="outline">
        <a href={exportHref("csv", filters)} download>
          {t("audit.actions.exportCsv")}
        </a>
      </Button>
      <Button asChild variant="outline">
        <a href={exportHref("jsonl", filters)} download>
          {t("audit.actions.exportJsonl")}
        </a>
      </Button>
    </Can>
  );
}
