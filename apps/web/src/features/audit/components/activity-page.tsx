import { AUDIT_CATALOG, isAuditEventKey, type AuditLogView } from "@agentlab/contracts/audit";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../../format";
import { Pager } from "../../../shared/components/pager";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { useAuditLogs } from "../api/audit";
import { useActivitySearch } from "../hooks/use-activity-search";
import { ActivityExportLinks, ActivityFilterBar } from "./activity-filters";
import { RESULT_LABELS } from "./labels";
import { PageLayout } from "../../../shared/components/page-layout";

function eventLabelKey(eventKey: string): string {
  return isAuditEventKey(eventKey) ? AUDIT_CATALOG[eventKey].i18nKey : eventKey;
}

function useActivityColumns(): readonly DataColumn<AuditLogView>[] {
  const { t, i18n } = useTranslation();
  return useMemo(
    () => [
      { id: "date", header: () => t("audit.fields.date"), cell: ({ row }) => formatDateTime(row.original.createdAt, i18n.language) },
      { id: "type", header: () => t("audit.fields.type"), cell: ({ row }) => t(eventLabelKey(row.original.eventKey)) },
      { id: "actor", header: () => t("audit.fields.actor"), cell: ({ row }) => row.original.actorId },
      { id: "result", header: () => t("audit.fields.result"), cell: ({ row }) => t(RESULT_LABELS[row.original.result].i18nKey) },
      { id: "correlationId", header: () => t("audit.fields.correlationId"), cell: ({ row }) => row.original.correlationId ?? t("common.none") },
    ],
    [t, i18n.language],
  );
}

export function ActivityPage(): ReactElement {
  const { t } = useTranslation();
  const [filters, setFilters] = useActivitySearch();
  const columns = useActivityColumns();
  const logs = useAuditLogs(filters);
  const items = logs.data?.items ?? [];
  return (
    <PageLayout title={t("nav.audit")} description={t("pages.activity.description")} actions={<ActivityExportLinks filters={filters} />}>
      <ActivityFilterBar filters={filters} onChange={setFilters} />
      <DataTable columns={columns} data={items} rowId={(log) => log.id} />
      {items.length === 0 ? <p>{t("audit.empty")}</p> : null}
      <Pager
        page={filters.page}
        pageSize={logs.data?.pageSize ?? 1}
        total={logs.data?.total ?? 0}
        onPage={(page) => { setFilters({ ...filters, page }); }}
      />
    </PageLayout>
  );
}
