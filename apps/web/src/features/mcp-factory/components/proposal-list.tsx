import { StatusBadge } from "../../../shared/components/status-badge";
import type { ProposalStatus, ProposalView } from "@agentlab/contracts/mcp-factory";
import { Button } from "@agentlab/ui/components/button";
import { useId, useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { Label, NativeSelect } from "../../../shared/components/form-fields";
import { Pager } from "../../../shared/components/pager";
import { formatDateTime } from "../../../format";
import { useProposals, type ProposalFilters } from "../api/mcp-factory";
import { MODE_LABELS, RISK_LABELS, STATUS_LABELS, STATUS_TONES } from "./labels";

export interface ProposalListProps {
  readonly filters: ProposalFilters;
  readonly onChange: (next: ProposalFilters) => void;
  /** Status filter options; an empty string first means "all". */
  readonly statuses: readonly (ProposalStatus | "")[];
  /** Empty-state copy; the factory list by default. */
  readonly empty?: { readonly i18nKey: string };
}

const FACTORY_EMPTY = { i18nKey: "factory.list.empty" } as const;

function useColumns(onOpen: (id: string) => void): readonly DataColumn<ProposalView>[] {
  const { t, i18n } = useTranslation();
  return useMemo(
    () => [
      { id: "tool", header: () => t("factory.fields.toolName"), cell: ({ row }) => row.original.toolName ?? t("common.none") },
      { id: "mode", header: () => t("factory.fields.mode"), cell: ({ row }) => t(MODE_LABELS[row.original.mode].i18nKey) },
      { id: "risk", header: () => t("factory.fields.riskTier"), cell: ({ row }) => t(RISK_LABELS[row.original.riskTier].i18nKey) },
      { id: "status", header: () => t("factory.fields.status"), cell: ({ row }) => <StatusBadge tone={STATUS_TONES[row.original.status]} label={t(STATUS_LABELS[row.original.status].i18nKey)} /> },
      { id: "createdAt", header: () => t("factory.fields.createdAt"), cell: ({ row }) => formatDateTime(row.original.createdAt, i18n.language) },
      {
        id: "actions",
        header: () => t("common.actions"),
        cell: ({ row }) => (
          <Button type="button" onClick={() => { onOpen(row.original.id); }}>
            {t("factory.actions.view")}
          </Button>
        ),
      },
    ],
    [t, i18n.language, onOpen],
  );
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
function useProposalPage(filters: ProposalFilters): { items: readonly ProposalView[]; isEmpty: boolean; pageSize: number; total: number } {
  const proposals = useProposals(filters);
  const items = proposals.data?.items ?? [];
  return { items, isEmpty: items.length === 0 && !proposals.isPending, pageSize: proposals.data?.pageSize ?? 1, total: proposals.data?.total ?? 0 };
}

export function ProposalList({ filters, onChange, statuses, empty = FACTORY_EMPTY }: ProposalListProps): ReactElement {
  const { t } = useTranslation();
  const { items, isEmpty, pageSize, total } = useProposalPage(filters);
  const columns = useColumns((proposalId) => { onChange({ ...filters, proposalId }); });
  return (
    <section className="flex flex-col gap-2" aria-label={t("factory.list.title")}>
      <h2 className="text-lg font-semibold">{t("factory.list.title")}</h2>
      <StatusFilter filters={filters} onChange={onChange} statuses={statuses} />
      {isEmpty ? <p>{t(empty.i18nKey)}</p> : null}
      {items.length > 0 ? <DataTable columns={columns} data={items} rowId={(item) => item.id} selectedId={filters.proposalId} /> : null}
      <Pager page={filters.page} pageSize={pageSize} total={total} onPage={(page) => { onChange({ ...filters, page }); }} />
    </section>
  );
}
