// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { FilterBar, type FilterField } from "./filter-bar";

const CLEAR = "Limpiar filtros";
const STATUS = "Estado";
const COUNT = "Mostrando 1-1 de 1";

function field(value: string): FilterField {
  return { id: "status", label: STATUS, value, options: [{ value: "active", label: "Activo" }, { value: "revoked", label: "Revocado" }] };
}

afterEach(cleanup);

describe("019 AC-03 020 AC-03 filter bar", () => {
  it("020 AC-03 a field without an all-choice offers no Todos and never shows Limpiar filtros", async () => {
    renderWithSession(<FilterBar fields={[{ ...field("active"), hasAll: false }]} onChange={vi.fn()} onClear={vi.fn()} />);
    expect(await screen.findByLabelText(STATUS)).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Todos" })).toBeNull();
    expect(screen.queryByRole("button", { name: CLEAR })).toBeNull();
  });

  it("020 AC-03 the search field reports typing and counts as an active filter", async () => {
    const onSearch = vi.fn();
    renderWithSession(<FilterBar fields={[]} search={{ label: "Buscar cliente", value: "ena", onChange: onSearch }} onChange={vi.fn()} onClear={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Buscar cliente"), { target: { value: "enaex" } });
    expect(onSearch).toHaveBeenCalledWith("enaex");
    expect(screen.getByRole("button", { name: CLEAR })).toBeTruthy();
  });

  it("019 AC-03 labelled filters, count line and no Limpiar filtros without an active filter", async () => {
    renderWithSession(<FilterBar fields={[field("")]} onChange={vi.fn()} onClear={vi.fn()} count={<p>{COUNT}</p>} />);
    expect(await screen.findByLabelText(STATUS)).toBeTruthy();
    expect(screen.getByText(COUNT)).toBeTruthy();
    expect(screen.queryByRole("button", { name: CLEAR })).toBeNull();
  });

  it("019 AC-03 changing a filter reports its id and value", async () => {
    const onChange = vi.fn();
    renderWithSession(<FilterBar fields={[field("")]} onChange={onChange} onClear={vi.fn()} count={null} />);
    fireEvent.change(await screen.findByLabelText(STATUS), { target: { value: "revoked" } });
    expect(onChange).toHaveBeenCalledWith("status", "revoked");
  });

  it("019 AC-03 Limpiar filtros appears with an active filter and clears", async () => {
    const onClear = vi.fn();
    renderWithSession(<FilterBar fields={[field("active")]} onChange={vi.fn()} onClear={onClear} count={null} />);
    fireEvent.click(await screen.findByRole("button", { name: CLEAR }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
