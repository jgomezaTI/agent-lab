// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { Pager, pageRange } from "./pager";

const PREVIOUS = "Anterior";
const NEXT = "Siguiente";

afterEach(cleanup);

function isDisabled(name: string): boolean {
  return screen.getByRole<HTMLButtonElement>("button", { name }).disabled;
}

describe("019 AC-04 pager", () => {
  it("019 AC-04 computes the visible range and page count", () => {
    expect(pageRange(1, 20, 0)).toEqual({ first: 0, last: 0, pages: 1 });
    expect(pageRange(2, 20, 45)).toEqual({ first: 21, last: 40, pages: 3 });
    expect(pageRange(3, 20, 45)).toEqual({ first: 41, last: 45, pages: 3 });
  });

  it("019 AC-04 shows the count line and disables Anterior on the first page", async () => {
    const onPage = vi.fn();
    renderWithSession(<Pager page={1} pageSize={20} total={45} onPage={onPage} />);
    expect(await screen.findByText("Mostrando 1-20 de 45")).toBeTruthy();
    expect(screen.getByText("Página 1 de 3")).toBeTruthy();
    expect(isDisabled(PREVIOUS)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: NEXT }));
    expect(onPage).toHaveBeenCalledWith(2);
  });

  it("019 AC-04 disables Siguiente on the last page", async () => {
    renderWithSession(<Pager page={3} pageSize={20} total={45} onPage={vi.fn()} />);
    expect(await screen.findByText("Página 3 de 3")).toBeTruthy();
    expect(isDisabled(NEXT)).toBe(true);
    expect(isDisabled(PREVIOUS)).toBe(false);
  });

  it("020 AC-07 renders nothing at all for an empty list, so no count line or buttons sit under the empty state", () => {
    const { container } = renderWithSession(<Pager page={1} pageSize={20} total={0} onPage={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("019 AC-04 a single page shows only the count line", async () => {
    renderWithSession(<Pager page={1} pageSize={20} total={3} onPage={vi.fn()} />);
    expect(await screen.findByText("Mostrando 1-3 de 3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: PREVIOUS })).toBeNull();
    expect(screen.queryByRole("button", { name: NEXT })).toBeNull();
    expect(screen.queryByText("Página 1 de 1")).toBeNull();
  });
});

