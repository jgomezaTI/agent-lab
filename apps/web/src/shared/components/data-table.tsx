import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@agentlab/ui/components/table";
import { FlexRender, stockFeatures, useTable, type ColumnDef, type RowData, type StockFeatures } from "@tanstack/react-table";
import type { ReactElement } from "react";

export type DataColumn<T extends RowData> = ColumnDef<StockFeatures, T>;

export interface DataTableProps<T extends RowData> {
  readonly columns: readonly DataColumn<T>[];
  readonly data: readonly T[];
  readonly rowId: (row: T) => string;
}

/** Server-paginated list rendered with TanStack Table v9 (`useTable` + `stockFeatures`) over shadcn table primitives. */
export function DataTable<T extends RowData>({ columns, data, rowId }: DataTableProps<T>): ReactElement {
  const table = useTable({ features: stockFeatures, columns: [...columns], data, getRowId: rowId });
  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead key={header.id} scope="col">
                <FlexRender header={header} />
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id}>
            {row.getAllCells().map((cell) => (
              <TableCell key={cell.id}>
                <FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
