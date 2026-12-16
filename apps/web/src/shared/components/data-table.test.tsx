// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { DataTable, nextSort, type DataColumn } from "./data-table";

interface Item {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
}

const NAME = "Nombre";
const KIND = "Tipo";
const COLUMNS: readonly DataColumn<Item>[] = [
  { id: "name", header: () => NAME, cell: ({ row }) => row.original.name },
  { id: "kind", header: () => KIND, cell: ({ row }) => row.original.kind },
];
const NAME_VALUE = "enaex-github";
const ROWS: readonly Item[] = [{ id: "1", name: NAME_VALUE, kind: "github" }];
const CAPTION = "Conexiones";
const SECONDARY_COLUMNS: readonly DataColumn<Item>[] = [
  { id: "name", header: () => NAME, cell: ({ row }) => row.original.name },
  { id: "kind", header: () => KIND, meta: { priority: "secondary" }, cell: ({ row }) => row.original.kind },
];

afterEach(cleanup);

describe("019 AC-01 AC-02 data table", () => {
  it("019 AC-01 header rows are 36 px and body rows 40 px", async () => {
    const { container } = renderWithSession(<DataTable columns={COLUMNS} data={ROWS} rowId={(row) => row.id} caption={CAPTION} />);
    expect(await screen.findByText(NAME_VALUE)).toBeTruthy();
    expect(container.querySelector("thead tr")?.className).toContain("h-9");
    expect(container.querySelector("tbody tr")?.className).toContain("h-10");
  });

  it("020 AC-09 021 AC-01 header 36 px and body 40 px with 16 px of horizontal padding, a muted 13 px header on the bg-muted header row", async () => {
    const { container } = renderWithSession(<DataTable columns={COLUMNS} data={ROWS} rowId={(row) => row.id} caption={CAPTION} />);
    expect(await screen.findByText(NAME_VALUE)).toBeTruthy();
    const header = container.querySelector("th");
    expect(header?.className).toContain("h-9 px-3 text-[13px]");
    expect(header?.className).toContain("md:px-4");
    expect(header?.className).toContain("text-muted-foreground");
    expect(container.querySelector("thead tr")?.className).toContain("bg-muted");
    expect(container.querySelector("td")?.className).toContain("h-10 px-3 py-0");
    expect(container.querySelector("td")?.className).toContain("md:px-4");
  });

  it("020 AC-10 021 AC-01 the table sits in a focusable, named, elevated scroll region and keeps 720 px from 768 px up, none on a phone", async () => {
    const { container } = renderWithSession(<DataTable columns={COLUMNS} data={ROWS} rowId={(row) => row.id} caption={CAPTION} />);
    const region = await screen.findByRole("region", { name: `Tabla de ${CAPTION}` });
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(region.className).toContain("overflow-x-auto");
    expect(region.className).toContain("rounded-lg bg-card shadow-card");
    expect(container.querySelector("table")?.className).toContain("md:min-w-[720px]");
    expect(container.querySelector("table")?.className).not.toMatch(/(^|\s)min-w-/u);
    expect(container.querySelector("td")?.className).toContain("whitespace-nowrap");
  });

  it("020 AC-10 secondary columns are hidden below 768 px and a compact table drops the minimum width", async () => {
    const { container } = renderWithSession(<DataTable columns={SECONDARY_COLUMNS} data={ROWS} rowId={(row) => row.id} caption={CAPTION} isCompact />);
    expect(await screen.findByText(NAME_VALUE)).toBeTruthy();
    expect(container.querySelectorAll("th")[1]?.className).toContain("hidden md:table-cell");
    expect(container.querySelectorAll("td")[1]?.className).toContain("hidden md:table-cell");
    expect(container.querySelectorAll("th")[0]?.className).not.toContain("hidden");
    expect(container.querySelector("table")?.className).not.toContain("min-w-");
  });

  it("020 AC-09 wide columns only show from 1536 px and the actions column stays pinned to the right edge", async () => {
    const columns: readonly DataColumn<Item>[] = [
      { id: "name", header: () => NAME, cell: ({ row }) => row.original.name },
      { id: "kind", header: () => KIND, meta: { priority: "wide" }, cell: ({ row }) => row.original.kind },
      { id: "actions", header: () => "Acciones", cell: () => "…" },
    ];
    const { container } = renderWithSession(<DataTable columns={columns} data={ROWS} rowId={(row) => row.id} caption={CAPTION} />);
    expect(await screen.findByText(NAME_VALUE)).toBeTruthy();
    const heads = container.querySelectorAll("th");
    expect(heads[1]?.className).toContain("hidden 2xl:table-cell");
    expect(heads[2]?.className).toContain("sticky right-0");
    expect(heads[2]?.className).toContain("bg-muted");
    expect(container.querySelectorAll("td")[2]?.className).toContain("sticky right-0");
    expect(heads[0]?.className).not.toContain("sticky");
    expect(container.querySelector("tbody tr")?.className).toContain("group");
  });

  it("021 AC-14 the open row uses the selected tint and a semibold main cell (021 AC-17 medium only on the isMain column, review B5); hover stays on the neutral accent", async () => {
    const columns: readonly DataColumn<Item>[] = [
      { id: "kind", header: () => KIND, cell: ({ row }) => row.original.kind },
      { id: "name", header: () => NAME, meta: { isMain: true }, cell: ({ row }) => row.original.name },
    ];
    const { container } = renderWithSession(<DataTable columns={columns} data={ROWS} rowId={(row) => row.id} caption={CAPTION} selectedId={ROWS[0]?.id ?? ""} />);
    expect(await screen.findByText(NAME_VALUE)).toBeTruthy();
    const row = container.querySelector("tbody tr[aria-current='true']");
    expect(row?.className).toContain("aria-[current=true]:bg-selected");
    expect(row?.className).toContain("hover:bg-accent");
    expect(row?.className).not.toContain("aria-[current=true]:bg-muted");
    const [first, main] = Array.from(container.querySelectorAll("tbody tr[aria-current='true'] td"), (cell) => cell.className);
    expect(String(main)).toContain("group-aria-[current=true]:font-semibold");
    expect(String(main)).toContain("font-medium text-foreground");
    expect(String(first)).not.toContain("font-medium");
  });

  it("019 AC-02 only whitelisted columns sort, with aria-sort and one change per click", async () => {
    const onChange = vi.fn();
    renderWithSession(<DataTable columns={COLUMNS} data={ROWS} rowId={(row) => row.id} caption={CAPTION} sort={{ fields: ["name"], value: { sort: "name", order: "asc" }, onChange }} />);
    const button = await screen.findByRole("button", { name: /Nombre/u });
    expect(button.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
    expect(button.querySelector("svg[aria-hidden='true']")?.getAttribute("data-sort")).toBe("ascending");
    expect(button.querySelector(".sr-only")?.textContent).toBe("ascendente");
    expect(screen.queryByRole("button", { name: KIND })).toBeNull();
    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ sort: "name", order: "desc" });
  });

  it("019 AC-02 a new field starts ascending and the same field flips", () => {
    expect(nextSort({ sort: "name", order: "desc" }, "createdAt")).toEqual({ sort: "createdAt", order: "asc" });
    expect(nextSort({ sort: "name", order: "desc" }, "name")).toEqual({ sort: "name", order: "asc" });
  });
});
