// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { ConfirmAction } from "./confirm-action";

const TRIGGER = "Revocar";
const CANCEL = "Cancelar";
const TITLE = "¿Revocar el secreto?";
const DESCRIPTION = "No se puede deshacer.";
const CONFIRM = "Sí, revocar";

afterEach(cleanup);

function renderConfirm(onConfirm: () => void): void {
  renderWithSession(<ConfirmAction triggerLabel={TRIGGER} title={TITLE} description={DESCRIPTION} confirmLabel={CONFIRM} onConfirm={onConfirm} />);
}

describe("019 AC-09 confirm dialog", () => {
  it("019 AC-09 opens an alertdialog with focus on Cancelar", async () => {
    renderConfirm(vi.fn());
    fireEvent.click(await screen.findByRole("button", { name: TRIGGER }));
    const dialog = await screen.findByRole("alertdialog", { name: TITLE });
    expect(dialog.textContent).toContain(DESCRIPTION);
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe(CANCEL);
    });
  });

  it("019 AC-09 confirming calls the action exactly once and closes", async () => {
    const onConfirm = vi.fn();
    renderConfirm(onConfirm);
    fireEvent.click(await screen.findByRole("button", { name: TRIGGER }));
    fireEvent.click(await screen.findByRole("button", { name: CONFIRM }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });

  it("019 AC-09 cancelling calls nothing and returns focus to the trigger", async () => {
    const onConfirm = vi.fn();
    renderConfirm(onConfirm);
    const trigger = await screen.findByRole("button", { name: TRIGGER });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog));
    expect(onConfirm).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });
});

function within(dialog: HTMLElement): HTMLElement {
  const cancel = [...dialog.querySelectorAll("button")].find((button) => button.textContent === CANCEL);
  if (cancel === undefined) throw new Error("missing cancel");
  return cancel;
}
