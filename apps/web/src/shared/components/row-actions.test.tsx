// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { RowActions } from "./row-actions";

const NAME = "enaex-github";
const TRIGGER = "Acciones para enaex-github";

afterEach(cleanup);

function open(): void {
  const trigger = screen.getByRole("button", { name: TRIGGER });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
}

describe("019 AC-05 row actions", () => {
  it("019 AC-05 lists the allowed actions with destructive ones last after a separator", async () => {
    renderWithSession(<RowActions name={NAME} actions={[{ id: "revoke", label: "Revocar", onSelect: vi.fn(), isDestructive: true }, { id: "test", label: "Probar", onSelect: vi.fn() }]} />);
    await screen.findByRole("button", { name: TRIGGER });
    open();
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Probar", "Revocar"]);
    expect(screen.getByRole("separator")).toBeTruthy();
    expect(screen.getByRole("button", { name: TRIGGER, hidden: true }).className).toContain("h-9 w-9");
  });

  it("019 AC-05 choosing an item runs it", async () => {
    const onSelect = vi.fn();
    renderWithSession(<RowActions name={NAME} actions={[{ id: "test", label: "Probar", onSelect }]} />);
    await screen.findByRole("button", { name: TRIGGER });
    open();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Probar" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("020 AC-13 an action that moves focus runs after the menu closes and receives the row button", async () => {
    const onSelect = vi.fn();
    renderWithSession(<RowActions name={NAME} actions={[{ id: "open", label: "Abrir sección", shouldMoveFocus: true, onSelect }]} />);
    await screen.findByRole("button", { name: TRIGGER });
    open();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Abrir sección" }));
    await waitFor(() => { expect(onSelect).toHaveBeenCalledTimes(1); });
    expect(onSelect.mock.calls[0]?.[0]).toBe(screen.getByRole("button", { name: TRIGGER }));
  });

  it("019 AC-05 a row without allowed actions has no menu", () => {
    const { container } = renderWithSession(<RowActions name={NAME} actions={[]} />);
    expect(container.querySelector("button")).toBeNull();
  });
});
