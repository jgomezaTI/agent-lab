// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/http";
import { renderWithSession } from "../testing/render";
import { ListState, type ListQuery } from "./list-state";

const ROWS = "filas";
const EMPTY = "Aún no hay registros.";
const query = (state: Partial<ListQuery>): ListQuery => ({ isPending: false, isError: false, error: null, refetch: () => Promise.resolve(), ...state });
const failure = (status: number): ApiError => new ApiError(status, { type: "about:blank", title: "Forbidden", status, instance: "/", correlationId: "corr-9" });

afterEach(cleanup);

describe("019 AC-07 list states", () => {
  it("019 AC-07 loading shows busy skeleton rows, empty shows the empty state, data shows the rows", async () => {
    const view = renderWithSession(<ListState query={query({ isPending: true })}>{ROWS}</ListState>);
    expect((await screen.findByRole("status")).getAttribute("aria-busy")).toBe("true");
    view.rerender(<ListState query={query({})} isEmpty empty={EMPTY}>{ROWS}</ListState>);
    expect(screen.getByText(EMPTY)).toBeTruthy();
    view.rerender(<ListState query={query({})}>{ROWS}</ListState>);
    expect(screen.getByText(ROWS)).toBeTruthy();
  });

  it("019 AC-07 an error shows the es-CL problem with Reintentar; 403 has no retry", async () => {
    const refetch = vi.fn(() => Promise.resolve());
    const view = renderWithSession(<ListState query={query({ isError: true, error: failure(500), refetch })}>{ROWS}</ListState>);
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(ROWS)).toBeNull();
    view.rerender(<ListState query={query({ isError: true, error: failure(403) })}>{ROWS}</ListState>);
    expect(screen.getByText("No tienes permiso para ver esta información.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    expect(screen.queryByText("Forbidden")).toBeNull();
  });
});
