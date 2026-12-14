import { AUDIT_CATALOG, isAuditEventKey, type AuditLogView } from "@agentlab/contracts/audit";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../../format";
import { Pager } from "../../../shared/components/pager";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { useAuditLogs } from "../api/audit";
import { useActivitySearch } from "../hooks/use-activity-search";
import { ActivityExportLinks, ActivityFilterBar } from "./activity-filters";
import { RESULT_LABELS, RESULT_TONES } from "./labels";
import { StatusBadge } from "../../../shared/components/status-badge";
import { PageLayout } from "../../../shared/components/page-layout";
import { ListState } from "../../../shared/components/list-state";
import { EmptyState } from "../../../shared/components/empty-state";
import { ListBlock, PageSection } from "../../../shared/components/page-section";
import { FilteredEmptyState } from "../../../shared/components/filtered-empty-state";

const SHORT_ID_LENGTH = 12;

function shortId(id: string): string {
  return id.length > SHORT_ID_LENGTH ? `${id.slice(0, SHORT_ID_LENGTH)}…` : id;
}

function eventLabelKey(eventKey: string): string {
  return isAuditEventKey(eventKey) ? AUDIT_CATALOG[eventKey].i18nKey : eventKey;
}

function useActivityColumns(): readonly DataColumn<AuditLogView>[] {
  const { t, i18n } = useTranslation();
  return useMemo(
    () => [
      { id: "date", header: () => t("audit.fields.date"), cell: ({ row }) => formatDateTime(row.original.createdAt, i18n.language) },
      { id: "type", header: () => t("audit.fields.type"), cell: ({ row }) => t(eventLabelKey(row.original.eventKey)) },
      { id: "actor", header: () => t("audit.fields.actor"), meta: { priority: "secondary" }, cell: ({ row }) => row.original.actorId },
      { id: "result", header: () => t("audit.fields.result"), cell: ({ row }) => <StatusBadge tone={RESULT_TONES[row.original.result]} label={t(RESULT_LABELS[row.original.result].i18nKey)} /> },
      {
        id: "correlationId",
        header: () => t("audit.fields.correlationId"),
        meta: { priority: "secondary" },
        cell: ({ row }) => (row.original.correlationId === null ? t("common.none") : <code className="font-mono text-[13px]" title={row.original.correlationId}>{shortId(row.original.correlationId)}</code>),
      },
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
  const isFiltered = filters.eventKey !== "" || filters.customerId !== "";
  return (
    <PageLayout title={t("nav.audit")} description={t("pages.activity.description")} actions={<ActivityExportLinks filters={filters} />}>
      <PageSection>
        <ListBlock toolbar={<ActivityFilterBar filters={filters} onChange={setFilters} />}>
          <ListState query={logs} isEmpty={items.length === 0} empty={isFiltered ? <FilteredEmptyState onClear={() => { setFilters({ ...filters, page: 1, eventKey: "", customerId: "" }); }} /> : <EmptyState title={t("audit.emptyTitle")} description={t("audit.empty")} />}>
            <DataTable columns={columns} data={items} rowId={(log) => log.id} caption={t("nav.audit")} />
          </ListState>
          <Pager
            page={filters.page}
            pageSize={logs.data?.pageSize ?? 1}
            total={logs.data?.total ?? 0}
            onPage={(page) => { setFilters({ ...filters, page }); }}
          />
        </ListBlock>
      </PageSection>
    </PageLayout>
  );
}
