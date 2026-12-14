import { StatusBadge } from "../../../shared/components/status-badge";
import type { ProposalStatus, ProposalView } from "@agentlab/contracts/mcp-factory";
import { Button } from "@agentlab/ui/components/button";
import { useId, useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { Label, NativeSelect } from "../../../shared/components/form-fields";
import { Pager } from "../../../shared/components/pager";
import { formatDate, formatDateTime } from "../../../format";
import { useProposals, type ProposalFilters } from "../api/mcp-factory";
import { MODE_LABELS, RISK_LABELS, STATUS_LABELS, STATUS_TONES } from "./labels";
import { ListState } from "../../../shared/components/list-state";
import { EmptyState } from "../../../shared/components/empty-state";

export interface ProposalListProps {
  readonly filters: ProposalFilters;
  readonly onChange: (next: ProposalFilters) => void;
  /** Status filter options; an empty string first means "all". */
  readonly statuses: readonly (ProposalStatus | "")[];
  /** Empty-state copy; the factory list by default. */
  readonly empty?: { readonly i18nKey: string };
}

const FACTORY_EMPTY = { i18nKey: "factory.list.empty" } as const;

/** With the detail open the list narrows to Herramienta, Estado y Fecha (spec 019 FR-012); the name opens a row. */
const COMPACT_COLUMNS: readonly string[] = ["tool", "status", "createdAt"];

function useColumns(onOpen: (id: string) => void, isCompact: boolean): readonly DataColumn<ProposalView>[] {
  const { t, i18n } = useTranslation();
  return useMemo(() => {
    const toolName = (proposal: ProposalView): string => proposal.toolName ?? t("common.none");
    const columns: readonly DataColumn<ProposalView>[] = [
      {
        id: "tool",
        header: () => t("factory.fields.toolName"),
        cell: ({ row }) => (isCompact ? (
          <Button type="button" variant="link" className="h-auto max-w-40 justify-start truncate p-0" title={toolName(row.original)} onClick={() => { onOpen(row.original.id); }}>
            <span className="truncate">{toolName(row.original)}</span>
          </Button>
        ) : toolName(row.original)),
      },
      { id: "mode", header: () => t("factory.fields.mode"), cell: ({ row }) => t(MODE_LABELS[row.original.mode].i18nKey) },
      { id: "risk", header: () => t("factory.fields.riskTier"), cell: ({ row }) => t(RISK_LABELS[row.original.riskTier].i18nKey) },
      { id: "status", header: () => t("factory.fields.status"), cell: ({ row }) => <StatusBadge tone={STATUS_TONES[row.original.status]} label={t(STATUS_LABELS[row.original.status].i18nKey)} /> },
      { id: "createdAt", header: () => t("factory.fields.createdAt"), cell: ({ row }) => <span className="whitespace-nowrap">{isCompact ? formatDate(new Date(row.original.createdAt), i18n.language) : formatDateTime(row.original.createdAt, i18n.language)}</span> },
      {
        id: "actions",
        header: () => t("common.actions"),
        cell: ({ row }) => (
          <Button type="button" onClick={() => { onOpen(row.original.id); }}>
            {t("factory.actions.view")}
          </Button>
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
  const statusId = useId();
  return (
    <div className="flex gap-2">
      <Label htmlFor={statusId}>{t("factory.fields.status")}</Label>
      <NativeSelect id={statusId} className="w-auto" value={filters.status} onChange={(event) => { onChange({ ...filters, page: 1, status: statusOf(event.target.value, statuses) }); }}>
        {statuses.map((status) => (
          <option key={status} value={status}>
            {status === "" ? t("common.all") : t(STATUS_LABELS[status].i18nKey)}
          </option>
        ))}
      </NativeSelect>
    </div>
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
  return (
    <section className="flex flex-col gap-2" aria-label={t("factory.list.title")}>
      <h2 className="text-lg font-semibold">{t("factory.list.title")}</h2>
      <StatusFilter filters={filters} onChange={onChange} statuses={statuses} />
      <ListState query={query} isEmpty={items.length === 0} empty={<EmptyState message={t(empty.i18nKey)} />}>
        <DataTable columns={columns} data={items} rowId={(item) => item.id} selectedId={filters.proposalId} />
      </ListState>
      <Pager page={filters.page} pageSize={pageSize} total={total} onPage={(page) => { onChange({ ...filters, page }); }} />
    </section>
  );
}
