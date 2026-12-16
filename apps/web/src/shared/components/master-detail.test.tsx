// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderWithSession, stubApi } from "../testing/render";
import { MasterDetail } from "./master-detail";

const ROWS = ["uno", "dos"] as const;
const PANEL = "Detalle de la propuesta";

function Harness(): ReactElement {
  const [selected, setSelected] = useState("");
  return (
    <MasterDetail
      label={PANEL}
      onClose={() => { setSelected(""); }}
      list={
        <table>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row} aria-current={row === selected ? "true" : undefined}>
                <td>
                  <button type="button" onClick={() => { setSelected(row); }}>{"Ver " + row}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      detail={selected === "" ? null : <h2>{"Propuesta " + selected}</h2>}
    />
  );
}

describe("MasterDetail", () => {
  beforeEach(() => { stubApi([]); });
  afterEach(cleanup);

  it("019 AC-10 shows the detail beside the list, announces it and closing focuses the opened row", async () => {
    renderWithSession(<Harness />);
    expect(screen.queryByRole("region", { name: PANEL })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Ver dos" }));
    expect(screen.getByRole("region", { name: PANEL })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Propuesta dos" })).toBeTruthy();
    expect(screen.getByText("Detalle abierto junto a la lista.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Volver a la lista" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar detalle" }));
    expect(screen.queryByRole("heading", { name: "Propuesta dos" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ver dos" }));
  });

  it("019 AC-10 below 1024 px opening the detail moves focus into it", async () => {
    Object.defineProperty(window, "innerWidth", { value: 800, configurable: true });
    renderWithSession(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Ver uno" }));
    expect(document.activeElement).toBe(screen.getByRole("region", { name: PANEL }));
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
  });

  it("021 AC-02 the detail panel is the level-2 surface: rounded card background, popover shadow and 16 px padding", async () => {
    renderWithSession(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Ver dos" }));
    const panel = screen.getByRole("region", { name: PANEL });
    for (const name of ["rounded-lg", "bg-card", "shadow-popover", "p-4", "lg:sticky"]) expect(panel.className).toContain(name);
    expect(panel.className).not.toMatch(/(^|\s)border(\s|$)/u);
  });
});
