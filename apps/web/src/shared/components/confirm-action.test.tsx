// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { ConfirmDialog } from "./confirm-action";

const TRIGGER = "Revocar";
const CANCEL = "Cancelar";
const TITLE = "¿Revocar el secreto?";
const DESCRIPTION = "No se puede deshacer.";
const CONFIRM = "Sí, revocar";

afterEach(cleanup);

function Harness({ onConfirm }: { readonly onConfirm: () => Promise<unknown> }): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => { setIsOpen(true); }}>{TRIGGER}</button>
      <ConfirmDialog isOpen={isOpen} onOpenChange={setIsOpen} title={TITLE} description={DESCRIPTION} confirmLabel={CONFIRM} onConfirm={onConfirm} />
    </>
  );
}

function renderConfirm(onConfirm: () => Promise<unknown>): void {
  renderWithSession(<Harness onConfirm={onConfirm} />);
}

function cancelIn(dialog: HTMLElement): HTMLElement {
  const cancel = [...dialog.querySelectorAll("button")].find((button) => button.textContent === CANCEL);
  if (cancel === undefined) throw new Error("missing cancel");
  return cancel;
}

describe("019 AC-09 confirm dialog", () => {
  it("019 AC-09 opens an alertdialog with focus on Cancelar", async () => {
    renderConfirm(vi.fn(() => Promise.resolve()));
    fireEvent.click(await screen.findByRole("button", { name: TRIGGER }));
    const dialog = await screen.findByRole("alertdialog", { name: TITLE });
    expect(dialog.textContent).toContain(DESCRIPTION);
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe(CANCEL);
    });
  });

  it("019 AC-09 confirming calls the action once, shows the pending state and closes when it settles", async () => {
    let settle: () => void = () => undefined;
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    renderConfirm(onConfirm);
    fireEvent.click(await screen.findByRole("button", { name: TRIGGER }));
    fireEvent.click(await screen.findByRole("button", { name: CONFIRM }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole("alertdialog");
    expect(screen.getByRole("button", { name: "Procesando..." })).toHaveProperty("disabled", true);
    expect(cancelIn(dialog)).toHaveProperty("disabled", true);
    settle();
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });

  it("019 AC-09 cancelling calls nothing and returns focus to the trigger", async () => {
    const onConfirm = vi.fn(() => Promise.resolve());
    renderConfirm(onConfirm);
    const trigger = await screen.findByRole("button", { name: TRIGGER });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(cancelIn(dialog));
    expect(onConfirm).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });
});
