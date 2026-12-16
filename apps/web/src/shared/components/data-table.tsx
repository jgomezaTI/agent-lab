import type { SortOrder } from "@agentlab/contracts/pagination";
import { Button } from "@agentlab/ui/components/button";
import { cn } from "@agentlab/ui/lib/utils";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@agentlab/ui/components/table";
import { FlexRender, stockFeatures, useTable, type ColumnDef, type RowData, type StockFeatures } from "@tanstack/react-table";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

/**
 * "secondary" columns drop out below 768 px so the primary ones stay readable on a phone (spec 020 FR-008);
 * "wide" columns only show from 1536 px, so a desktop table at 1280 px never scrolls (review B1).
 */
type ColumnPriority = "primary" | "secondary" | "wide";

/** isMain marks the column that identifies a row (name, id, event type): only it gets the medium weight (021 review B5). */
export type DataColumn<T extends RowData> = ColumnDef<StockFeatures, T> & { readonly meta?: { readonly priority?: ColumnPriority; readonly isMain?: boolean } };

/** A scrolling region must be reachable by keyboard so its overflow can be scrolled without a mouse (WCAG 2.1.1, axe scrollable-region-focusable). */
const SCROLL_REGION_TAB_STOP = 0;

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
  /** The list's name; the scroll region around the table is announced as "Tabla de <name>" so it never repeats its section's name. */
  readonly caption: string;
  /** Narrow host (a master-detail list column): the table fills it instead of keeping its 720 px minimum from 768 px up. */
  readonly isCompact?: boolean;
}

const PRIORITY_CLASSES: Readonly<Record<ColumnPriority, string | undefined>> = { primary: undefined, secondary: "hidden md:table-cell", wide: "hidden 2xl:table-cell" };

/** The row actions stay pinned to the right edge, so a table that scrolls never hides them (review B1). */
const ACTIONS_COLUMN = "actions";
/** The identifying column (meta.isMain) is medium foreground (FR-024); dates and other cells stay normal. The open row reads as
 * selected by its tint and a stronger weight on that cell (FR-020). */
const MAIN_CELL = "font-medium text-foreground group-aria-[current=true]:font-semibold";
const STICKY_HEAD = "sticky right-0 border-l border-border bg-muted";
const STICKY_CELL = "sticky right-0 border-l border-border bg-card group-hover:bg-accent group-aria-[current=true]:bg-selected";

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

/**
 * Server-paginated list (TanStack Table v9): 36 px header, 40 px rows, scrolls inside a named region on narrow screens (spec 019 AC-01, spec 020 FR-007, FR-008).
 * The region is the elevated level-1 surface (spec 021 FR-003): it clips its own corners and still scrolls horizontally, and its focus ring is not clipped by a parent.
 */
export function DataTable<T extends RowData>({ columns, data, rowId, sort, selectedId, caption, isCompact = false }: DataTableProps<T>): ReactElement {
  const { t } = useTranslation();
  const table = useTable({ features: stockFeatures, columns: [...columns], data, getRowId: rowId });
  const priorities = new Map(columns.map((column) => [column.id, PRIORITY_CLASSES[column.meta?.priority ?? "primary"]]));
  const placed = (column: { readonly id: string }, sticky: string): string | undefined => cn(priorities.get(column.id), column.id === ACTIONS_COLUMN && sticky);
  const mains = new Set(columns.filter((column) => column.meta?.isMain === true).map((column) => column.id));
  return (
    <div role="region" aria-label={t("table.region", { name: caption })} tabIndex={SCROLL_REGION_TAB_STOP} className="overflow-x-auto rounded-lg bg-card shadow-card">
      <table className={isCompact ? "w-full caption-bottom text-sm" : "w-full caption-bottom text-sm md:min-w-[720px]"}>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="h-9 bg-muted hover:bg-muted">
              {group.headers.map((header) => {
                const state = ariaSort(sort, header.column.id);
                return (
                  <TableHead key={header.id} scope="col" aria-sort={state} className={cn("h-9 px-3 text-[13px] font-medium text-muted-foreground whitespace-nowrap md:px-4", placed(header.column, STICKY_HEAD))}>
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
            <TableRow key={row.id} className="group h-10 aria-[current=true]:bg-selected" aria-current={row.id === selectedId ? "true" : undefined}>
              {row.getAllCells().map((cell) => (
                <TableCell key={cell.id} className={cn("h-10 px-3 py-0 align-middle whitespace-nowrap md:px-4", mains.has(cell.column.id) && MAIN_CELL, placed(cell.column, STICKY_CELL))}>
                  <FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </table>
    </div>
  );
}
