// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { FilterBar, type FilterField } from "./filter-bar";

const CLEAR = "Limpiar filtros";
const STATUS = "Estado";
const SEARCH = "Buscar cliente";
const COUNT = "Mostrando 1-1 de 1";

function field(value: string): FilterField {
  return { id: "status", label: STATUS, value, options: [{ value: "active", label: "Activo" }, { value: "revoked", label: "Revocado" }] };
}

afterEach(cleanup);

describe("019 AC-03 020 AC-05 020 AC-06 filter bar", () => {
  it("020 AC-05 a field without an all-choice offers no Todos and never shows Limpiar filtros", async () => {
    renderWithSession(<FilterBar fields={[{ ...field("active"), hasAll: false }]} onChange={vi.fn()} onClear={vi.fn()} />);
    expect(await screen.findByLabelText(STATUS)).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Todos" })).toBeNull();
    expect(screen.queryByRole("button", { name: CLEAR })).toBeNull();
  });

  it("020 AC-05 the search field reports typing and counts as an active filter", async () => {
    const onSearch = vi.fn();
    renderWithSession(<FilterBar fields={[]} search={{ label: SEARCH, value: "ena", onChange: onSearch }} onChange={vi.fn()} onClear={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText(SEARCH), { target: { value: "enaex" } });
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

  it("020 AC-05 each label sits above its 36 px control in the DOM and the field is 224 px wide (search 256 px) from 640 px", async () => {
    const { container } = renderWithSession(<FilterBar fields={[field("")]} search={{ label: SEARCH, value: "", onChange: vi.fn() }} onChange={vi.fn()} onClear={vi.fn()} />);
    const select = await screen.findByLabelText(STATUS);
    const label = container.querySelector(`label[for='${select.id}']`);
    expect(label?.compareDocumentPosition(select)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(select.className).toContain("h-9 w-full");
    expect(select.parentElement?.className).toContain("flex-col gap-1 sm:w-56");
    expect(screen.getByLabelText(SEARCH).parentElement?.className).toContain("sm:w-64");
    expect(label?.className).toContain("text-[13px]");
    expect(label?.textContent).not.toContain(":");
  });

  it("020 AC-06 fields take the full width below 640 px with 12 px between them, and Limpiar filtros is 36 px tall", async () => {
    const { container } = renderWithSession(<FilterBar fields={[field("active")]} onChange={vi.fn()} onClear={vi.fn()} />);
    await screen.findByLabelText(STATUS);
    expect(container.querySelector(".flex-col.gap-3")).not.toBeNull();
    expect(screen.getByLabelText(STATUS).parentElement?.className).toContain("w-full");
    expect(screen.getByRole("button", { name: CLEAR }).className).toContain("h-9");
  });
});
