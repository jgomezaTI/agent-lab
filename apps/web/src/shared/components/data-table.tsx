import type { SortOrder } from "@agentlab/contracts/pagination";
import { Button } from "@agentlab/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@agentlab/ui/components/table";
import { FlexRender, stockFeatures, useTable, type ColumnDef, type RowData, type StockFeatures } from "@tanstack/react-table";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export type DataColumn<T extends RowData> = ColumnDef<StockFeatures, T>;

export interface SortValue {
  readonly sort: string;
  readonly order: SortOrder;
}

/** Server-side sort: only the whitelisted column ids get a header button (spec 019 AC-02). */
interface DataTableSort {
  readonly fields: readonly string[];
  readonly value: SortValue;
  readonly onChange: (next: SortValue) => void;
}

export interface DataTableProps<T extends RowData> {
  readonly columns: readonly DataColumn<T>[];
  readonly data: readonly T[];
  readonly rowId: (row: T) => string;
  readonly sort?: DataTableSort;
  /** Row marked as the open one (master-detail) with aria-current. */
  readonly selectedId?: string;
}

type AriaSort = "ascending" | "descending" | "none";

const SORT_LABELS = {
  ascending: { i18nKey: "table.ascending" },
  descending: { i18nKey: "table.descending" },
} as const;

export function nextSort(current: SortValue, field: string): SortValue {
  if (current.sort !== field) return { sort: field, order: "asc" };
  return { sort: field, order: current.order === "asc" ? "desc" : "asc" };
}

function ariaSort(sort: DataTableSort | undefined, field: string): AriaSort | undefined {
  if (sort === undefined || !sort.fields.includes(field)) return undefined;
  if (sort.value.sort !== field) return "none";
  return sort.value.order === "asc" ? "ascending" : "descending";
}

/** Arrow drawn inline (no icon dependency); the order is spoken through aria-sort and a screen-reader-only word. */
function SortIndicator({ state, label }: { readonly state: "ascending" | "descending"; readonly label: string }): ReactElement {
  return (
    <>
      <svg aria-hidden="true" data-sort={state} viewBox="0 0 16 16" width="12" height="12" className={state === "descending" ? "rotate-180 text-muted-foreground" : "text-muted-foreground"} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 13V3M4 7l4-4 4 4" />
      </svg>
      <span className="sr-only">{label}</span>
    </>
  );
}

/** Server-paginated list (TanStack Table v9) with 36 px header rows and 40 px body rows (spec 019 AC-01). */
export function DataTable<T extends RowData>({ columns, data, rowId, sort, selectedId }: DataTableProps<T>): ReactElement {
  const { t } = useTranslation();
  const table = useTable({ features: stockFeatures, columns: [...columns], data, getRowId: rowId });
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id} className="h-9 bg-muted/50 hover:bg-muted/50">
            {group.headers.map((header) => {
              const state = ariaSort(sort, header.column.id);
              return (
                <TableHead key={header.id} scope="col" aria-sort={state} className="h-9 px-4 text-[13px] font-medium">
                  {sort === undefined || state === undefined ? (
                    <FlexRender header={header} />
                  ) : (
                    <Button type="button" variant="ghost" size="sm" className="-ml-3 text-[13px] text-muted-foreground" onClick={() => { sort.onChange(nextSort(sort.value, header.column.id)); }}>
                      <FlexRender header={header} />
                      {state === "none" ? null : <SortIndicator state={state} label={t(SORT_LABELS[state].i18nKey)} />}
                    </Button>
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id} className="h-10 aria-[current=true]:bg-muted" aria-current={row.id === selectedId ? "true" : undefined}>
            {row.getAllCells().map((cell) => (
              <TableCell key={cell.id} className="px-4 py-1">
                <FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </div>
  );
}
