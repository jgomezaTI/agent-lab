import { StatusBadge } from "../../../shared/components/status-badge";
import type { ProposalStatus, ProposalView } from "@agentlab/contracts/mcp-factory";
import { Button } from "@agentlab/ui/components/button";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { RowActions } from "../../../shared/components/row-actions";
import { FilterBar } from "../../../shared/components/filter-bar";
import { Pager } from "../../../shared/components/pager";
import { formatDateTime } from "../../../format";
import { useProposals, type ProposalFilters } from "../api/mcp-factory";
import { MODE_LABELS, RISK_LABELS, STATUS_LABELS, STATUS_TONES } from "./labels";
import { ListBlock, PageSection } from "../../../shared/components/page-section";
import { FilteredEmptyState } from "../../../shared/components/filtered-empty-state";
import { ListState } from "../../../shared/components/list-state";
import { EmptyState } from "../../../shared/components/empty-state";

export interface ProposalListProps {
  readonly filters: ProposalFilters;
  readonly onChange: (next: ProposalFilters) => void;
  /** Status filter options; an empty string first means "all". */
  readonly statuses: readonly (ProposalStatus | "")[];
  /** Empty-state copy (title and sentence); the factory list by default. */
  readonly empty?: { readonly i18nKey: string; readonly title: { readonly i18nKey: string } };
}

const FACTORY_EMPTY = { i18nKey: "factory.list.empty", title: { i18nKey: "factory.emptyTitle" } } as const;

/** With the detail open the list narrows to Herramienta and Estado (spec 019 FR-012, amended by the 021 review B2: the date no
 * longer fits the 480 px list beside the soft pill, and a second line would break the 40 px row); the name opens a row.
 * The name is table text, not an accent link (spec 021 FR-006): neutral foreground, underline on hover, semibold when open. */
const COMPACT_COLUMNS: readonly string[] = ["tool", "status"];

function useColumns(onOpen: (id: string) => void, isCompact: boolean): readonly DataColumn<ProposalView>[] {
  const { t, i18n } = useTranslation();
  return useMemo(() => {
    const toolName = (proposal: ProposalView): string => proposal.toolName ?? t("common.none");
    const columns: readonly DataColumn<ProposalView>[] = [
      {
        id: "tool",
        header: () => t("factory.fields.toolName"),
        meta: { isMain: true },
        cell: ({ row }) => (isCompact ? (
          <Button type="button" variant="link" className="h-auto max-w-40 justify-start truncate p-0 font-medium text-foreground hover:underline group-aria-[current=true]:font-semibold" title={toolName(row.original)} onClick={() => { onOpen(row.original.id); }}>
            <span className="truncate">{toolName(row.original)}</span>
          </Button>
        ) : toolName(row.original)),
      },
      { id: "mode", header: () => t("factory.fields.mode"), meta: { priority: "wide" }, cell: ({ row }) => t(MODE_LABELS[row.original.mode].i18nKey) },
      { id: "risk", header: () => t("factory.fields.riskTier"), cell: ({ row }) => t(RISK_LABELS[row.original.riskTier].i18nKey) },
      { id: "status", header: () => t("factory.fields.status"), cell: ({ row }) => <StatusBadge tone={STATUS_TONES[row.original.status]} label={t(STATUS_LABELS[row.original.status].i18nKey)} /> },
      { id: "createdAt", header: () => t("factory.fields.createdAt"), cell: ({ row }) => <span className="tabular-nums">{formatDateTime(row.original.createdAt, i18n.language)}</span> },
      {
        id: "actions",
        header: () => t("common.actions"),
        cell: ({ row }) => (
          <RowActions
            name={toolName(row.original)}
            actions={[
              {
                id: "view",
                label: t("factory.actions.view"),
                icon: "eye",
                onSelect: () => { onOpen(row.original.id); },
              },
            ]}
          />
        ),
      },
    ];
    return isCompact ? columns.filter((column) => COMPACT_COLUMNS.includes(column.id ?? "")) : columns;
  }, [t, i18n.language, onOpen, isCompact]);
}

export function statusOf(value: string, statuses: readonly (ProposalStatus | "")[]): ProposalStatus | "" {
  return statuses.find((status) => status === value) ?? "";
}

function StatusFilter({ filters, onChange, statuses }: Omit<ProposalListProps, "empty">): ReactElement {
  const { t } = useTranslation();
  return (
    <FilterBar
      fields={[{
        id: "status",
        label: t("factory.fields.status"),
        value: filters.status,
        hasAll: statuses.includes(""),
        options: statuses.filter((status): status is ProposalStatus => status !== "").map((status) => ({ value: status, label: t(STATUS_LABELS[status].i18nKey) })),
      }]}
      onChange={(_id, value) => { onChange({ ...filters, page: 1, status: statusOf(value, statuses) }); }}
      onClear={() => { onChange({ ...filters, page: 1, status: "" }); }}
    />
  );
}

/** Server-paginated proposal list with a status filter; opening a row puts its id in the URL. */
function useProposalPage(filters: ProposalFilters): { query: ReturnType<typeof useProposals>; items: readonly ProposalView[]; pageSize: number; total: number } {
  const query = useProposals(filters);
  return { query, items: query.data?.items ?? [], pageSize: query.data?.pageSize ?? 1, total: query.data?.total ?? 0 };
}

export function ProposalList({ filters, onChange, statuses, empty = FACTORY_EMPTY }: ProposalListProps): ReactElement {
  const { t } = useTranslation();
  const { query, items, pageSize, total } = useProposalPage(filters);
  const columns = useColumns((proposalId) => { onChange({ ...filters, proposalId }); }, filters.proposalId !== "");
  const isFiltered = statuses.includes("") && filters.status !== "";
  return (
    <PageSection title={t("factory.list.title")} isTitleHidden>
      <ListBlock toolbar={<StatusFilter filters={filters} onChange={onChange} statuses={statuses} />}>
        <ListState query={query} isEmpty={items.length === 0} empty={isFiltered ? <FilteredEmptyState onClear={() => { onChange({ ...filters, page: 1, status: "" }); }} /> : <EmptyState title={t(empty.title.i18nKey)} description={t(empty.i18nKey)} />}>
          <DataTable columns={columns} data={items} rowId={(item) => item.id} selectedId={filters.proposalId} caption={t("factory.list.title")} isCompact={filters.proposalId !== ""} />
        </ListState>
        <Pager page={filters.page} pageSize={pageSize} total={total} onPage={(page) => { onChange({ ...filters, page }); }} />
      </ListBlock>
    </PageSection>
  );
}
