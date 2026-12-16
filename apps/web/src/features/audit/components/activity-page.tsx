import { AUDIT_CATALOG, isAuditEventKey, type AuditLogView } from "@agentlab/contracts/audit";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime, formatShortDateTime } from "../../../format";
import { AvatarName } from "../../../shared/components/avatar";
import { RelativeTime } from "../../../shared/components/relative-time";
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
import { ShortId } from "../../../shared/components/short-id";


function eventLabelKey(eventKey: string): string {
  return isAuditEventKey(eventKey) ? AUDIT_CATALOG[eventKey].i18nKey : eventKey;
}

/** Below 768 px the date drops its year and the event type truncates at 7 rem, so Fecha, Tipo and Resultado fit 343 px
 * (review B2, 021 review B3: with Tipo now medium weight the date stays normal and Tipo narrows to keep 020 AC-10). */
/** Spec 021 FR-018 / D-3: relative under 24 h, then this absolute date; the full date is always in the time element's title. */
function DateCell({ value, locale }: { readonly value: string; readonly locale: string }): ReactElement {
  const absolute = (
    <>
      <span className="md:hidden">{formatShortDateTime(value, locale)}</span>
      <span className="hidden md:inline">{formatDateTime(value, locale)}</span>
    </>
  );
  return <span className="font-normal tabular-nums"><RelativeTime value={value} within="day" fallback={absolute} /></span>;
}

function EventType({ label }: { readonly label: string }): ReactElement {
  return <span className="block max-w-28 truncate md:max-w-none" title={label}>{label}</span>;
}

function useActivityColumns(): readonly DataColumn<AuditLogView>[] {
  const { t, i18n } = useTranslation();
  return useMemo(
    () => [
      { id: "date", header: () => t("audit.fields.date"), cell: ({ row }) => <DateCell value={row.original.createdAt} locale={i18n.language} /> },
      { id: "type", header: () => t("audit.fields.type"), meta: { isMain: true }, cell: ({ row }) => <EventType label={t(eventLabelKey(row.original.eventKey))} /> },
      { id: "actor", header: () => t("audit.fields.actor"), meta: { priority: "secondary" }, cell: ({ row }) => <AvatarName name={row.original.actorId} /> },
      { id: "result", header: () => t("audit.fields.result"), cell: ({ row }) => <StatusBadge tone={RESULT_TONES[row.original.result]} label={t(RESULT_LABELS[row.original.result].i18nKey)} /> },
      {
        id: "correlationId",
        header: () => t("audit.fields.correlationId"),
        meta: { priority: "secondary" },
        cell: ({ row }) => (row.original.correlationId === null ? t("common.none") : <ShortId value={row.original.correlationId} />),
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
    <PageLayout icon="pulse" title={t("nav.audit")} description={t("pages.activity.description")} actions={<ActivityExportLinks filters={filters} />}>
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
