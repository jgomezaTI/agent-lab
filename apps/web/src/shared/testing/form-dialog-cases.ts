import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";

/**
 * Shared steps for the per-form unit tests of spec 022 phase 3: every form dialog is opened, closed clean, closed after
 * type-then-erase and closed dirty the same way, so each page test states only its trigger, title and first field.
 */
const DISCARD_TITLE = "¿Descartar los cambios?";
const TYPED = "x";

export async function openFormDialog(trigger: string, title: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: trigger }));
  const dialog = await screen.findByRole("dialog", { name: title });
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  return dialog;
}

export async function expectFocusOn(dialog: HTMLElement, label: string): Promise<void> {
  await waitFor(() => { expect(document.activeElement).toBe(within(dialog).getByLabelText(label)); });
}

/** Types into a field of the open dialog and waits for react-hook-form to see it. */
export async function typeInto(dialog: HTMLElement, label: string, value: string): Promise<void> {
  const field = within(dialog).getByLabelText<HTMLInputElement>(label);
  fireEvent.input(field, { target: { value } });
  await waitFor(() => { expect(field.value).toBe(value); });
}

/** Escape on a clean dialog closes it with no confirmation (022 AC-06). */
export async function expectCleanClose(dialog: HTMLElement): Promise<void> {
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
  expect(screen.queryByRole("alertdialog")).toBeNull();
}

/** Type then erase: still clean, Escape closes with no confirmation (022 AC-06, spec R8). */
export async function expectTypeEraseClean(dialog: HTMLElement, label: string): Promise<void> {
  const field = within(dialog).getByLabelText<HTMLInputElement>(label);
  const initial = field.value;
  await typeInto(dialog, label, `${initial}${TYPED}`);
  await typeInto(dialog, label, initial);
  await expectCleanClose(dialog);
}

/** A typed value makes Escape ask "¿Descartar los cambios?" (022 AC-07). */
export async function expectDirtyCloseAsks(dialog: HTMLElement, label: string): Promise<void> {
  const field = within(dialog).getByLabelText<HTMLInputElement>(label);
  await typeInto(dialog, label, `${field.value}${TYPED}`);
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(await screen.findByRole("alertdialog", { name: DISCARD_TITLE })).toBeTruthy();
}
