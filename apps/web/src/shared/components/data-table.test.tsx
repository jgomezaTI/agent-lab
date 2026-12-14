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
const ROWS: readonly Item[] = [{ id: "1", name: "enaex-github", kind: "github" }];

afterEach(cleanup);

describe("019 AC-01 AC-02 data table", () => {
  it("019 AC-01 header rows are 36 px and body rows 40 px", async () => {
    const { container } = renderWithSession(<DataTable columns={COLUMNS} data={ROWS} rowId={(row) => row.id} />);
    expect(await screen.findByText("enaex-github")).toBeTruthy();
    expect(container.querySelector("thead tr")?.className).toContain("h-9");
    expect(container.querySelector("tbody tr")?.className).toContain("h-10");
  });

  it("019 AC-02 only whitelisted columns sort, with aria-sort and one change per click", async () => {
    const onChange = vi.fn();
    renderWithSession(<DataTable columns={COLUMNS} data={ROWS} rowId={(row) => row.id} sort={{ fields: ["name"], value: { sort: "name", order: "asc" }, onChange }} />);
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
