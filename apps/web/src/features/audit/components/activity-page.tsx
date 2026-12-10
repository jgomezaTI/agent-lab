import { AUDIT_CATALOG, isAuditEventKey, type AuditLogView } from "@agentlab/contracts/audit";
import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../../format";
import { Pager } from "../../../shared/components/pager";
import { useAuditLogs, type ActivityFilters } from "../api/audit";
import { ActivityFilterBar } from "./activity-filters";
import { RESULT_LABELS } from "./labels";

const INITIAL: ActivityFilters = { page: 1, eventKey: "", customerId: "" };

function eventLabelKey(eventKey: string): string {
  return isAuditEventKey(eventKey) ? AUDIT_CATALOG[eventKey].i18nKey : eventKey;
}

function ActivityTable({ items }: { readonly items: readonly AuditLogView[] }): ReactElement {
  const { t, i18n } = useTranslation();
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">{t("audit.fields.date")}</th>
          <th scope="col">{t("audit.fields.type")}</th>
          <th scope="col">{t("audit.fields.actor")}</th>
          <th scope="col">{t("audit.fields.result")}</th>
          <th scope="col">{t("audit.fields.correlationId")}</th>
        </tr>
      </thead>
      <tbody>
        {items.map((log) => (
          <tr key={log.id}>
            <td>{formatDateTime(log.createdAt, i18n.language)}</td>
            <td>{t(eventLabelKey(log.eventKey))}</td>
            <td>{log.actorId}</td>
            <td>{t(RESULT_LABELS[log.result].i18nKey)}</td>
            <td>{log.correlationId ?? t("common.none")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ActivityPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<ActivityFilters>(INITIAL);
  const logs = useAuditLogs(filters);
  const items = logs.data?.items ?? [];
  return (
    <main className="flex flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">{t("nav.audit")}</h1>
      <ActivityFilterBar filters={filters} onChange={setFilters} />
      <ActivityTable items={items} />
      {items.length === 0 ? <p>{t("audit.empty")}</p> : null}
      <Pager
        page={filters.page}
        pageSize={logs.data?.pageSize ?? 1}
        total={logs.data?.total ?? 0}
        onPage={(page) => { setFilters({ ...filters, page }); }}
      />
    </main>
  );
}
