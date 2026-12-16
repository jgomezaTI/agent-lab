// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import { useFormDialog, useFormDialogBinding, useFormDialogControls } from "../hooks/use-form-dialog";
import { renderWithSession } from "../testing/render";
import { FormDialog } from "./form-dialog";
import { FormDialogTrigger } from "./form-dialog-trigger";
import { ToastHost } from "./toast";

const OPEN = "Nuevo secreto";
const FALLBACK = "Encabezado";
const NAME = "Nombre";
const VALUE = "Valor";
const SAVE = "Guardar";
const CREATED = "Secreto creado";
const CLOSE = "Cerrar";
const DISCARD_TITLE = "¿Descartar los cambios?";
const KEEP = "Seguir editando";
const DISCARD = "Descartar";
const BUSY = "Ocupado";
const TYPED = "enaex";

function Fields({ isValueAutofocus }: { readonly isValueAutofocus: boolean }): ReactElement {
  const form = useForm({ defaultValues: { name: "", value: "" } });
  useFormDialogBinding(form);
  const controls = useFormDialogControls();
  return (
    <form>
      <label htmlFor="name">{NAME}</label>
      <input id="name" {...form.register("name")} />
      <label htmlFor="value">{VALUE}</label>
      <input id="value" {...form.register("value")} {...(isValueAutofocus ? { "data-autofocus": "" } : {})} />
      <button type="button" onClick={() => { controls?.saved(); }}>{SAVE}</button>
      <button type="button" onClick={() => { controls?.setBusy(true); }}>{BUSY}</button>
    </form>
  );
}

interface HarnessProps {
  readonly isValueAutofocus?: boolean;
  readonly isTriggerRemovedOnOpen?: boolean;
  readonly description?: string;
}

function Harness({ isValueAutofocus = false, isTriggerRemovedOnOpen = false, description }: HarnessProps): ReactElement {
  const dialog = useFormDialog("secret");
  const [isTriggerShown, setIsTriggerShown] = useState(true);
  return (
    <ToastHost>
      <h1>{FALLBACK}</h1>
      {isTriggerShown ? (
        <button type="button" onClick={(event) => { dialog.open(event.currentTarget); if (isTriggerRemovedOnOpen) setIsTriggerShown(false); }}>{OPEN}</button>
      ) : null}
      <FormDialogTrigger dialog={dialog} isFallback variant="outline">{FALLBACK}</FormDialogTrigger>
      <FormDialog dialog={dialog} title={OPEN} size="sm" entity="secret" description={description}>
        <Fields isValueAutofocus={isValueAutofocus} />
      </FormDialog>
    </ToastHost>
  );
}

afterEach(cleanup);

async function openDialog(props: HarnessProps = {}): Promise<HTMLElement> {
  renderWithSession(<Harness {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: OPEN }));
  return screen.findByRole("dialog", { name: OPEN });
}

describe("022 FR-001 form dialog shell", () => {
  it("022 AC-01 AC-12 opens a modal dialog named by its h2 title, with no aria-describedby when there is no description", async () => {
    const dialog = await openDialog();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.hasAttribute("aria-describedby")).toBe(false);
    expect(screen.getByRole("heading", { level: 2, name: OPEN })).toBeTruthy();
    expect(screen.getByRole("button", { name: CLOSE }).className).toContain("size-8");
  });

  it("022 AC-01 a description is linked through aria-describedby", async () => {
    const dialog = await openDialog({ description: VALUE });
    const id = dialog.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(id)?.textContent).toBe(VALUE);
  });

  it("019 AC-08 022 AC-04 focus starts on the first field, never on the close button", async () => {
    await openDialog();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByLabelText(NAME)); });
  });

  it("022 AC-04 a field marked data-autofocus wins", async () => {
    await openDialog({ isValueAutofocus: true });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByLabelText(VALUE)); });
  });

  it("022 AC-04 Tab and Shift+Tab loop between the close button and the first field", async () => {
    await openDialog();
    const close = screen.getByRole("button", { name: CLOSE });
    const first = screen.getByLabelText(NAME);
    close.focus();
    fireEvent.keyDown(close, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(close);
  });

  it("022 FR-007 the page behind is hidden from assistive technology while open", async () => {
    await openDialog();
    const fallback = screen.getByText(FALLBACK, { selector: "h1" });
    expect(fallback.closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("019 AC-08 022 AC-05 closing returns focus to the trigger that opened it", async () => {
    await openDialog();
    const trigger = screen.getByText(OPEN, { selector: "button" });
    fireEvent.click(screen.getByRole("button", { name: CLOSE }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    await waitFor(() => { expect(document.activeElement).toBe(trigger); });
  });

  it("022 AC-05 when the trigger is gone, focus goes to the view's fallback trigger", async () => {
    await openDialog({ isTriggerRemovedOnOpen: true });
    fireEvent.click(screen.getByRole("button", { name: CLOSE }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    await waitFor(() => { expect(document.activeElement?.textContent).toBe(FALLBACK); });
  });

  it("019 AC-08 021 AC-16 022 AC-11 a save closes the dialog and raises the entity toast once, after the close", async () => {
    await openDialog();
    expect(screen.queryByText(CREATED)).toBeNull();
    act(() => { fireEvent.click(screen.getByRole("button", { name: SAVE })); });
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(await screen.findAllByText(CREATED)).toHaveLength(1);
  });
});

async function typeName(): Promise<HTMLInputElement> {
  const input = screen.getByLabelText<HTMLInputElement>(NAME);
  fireEvent.input(input, { target: { value: TYPED } });
  await waitFor(() => { expect(input.value).toBe(TYPED); });
  return input;
}

function closeButton(): HTMLElement {
  const buttons = screen.getAllByRole("button", { name: CLOSE });
  const button = buttons.at(0);
  if (button === undefined) throw new Error("missing close");
  return button;
}

const PATHS: readonly (readonly [string, (dialog: HTMLElement) => void])[] = [
  ["Escape", (dialog) => { fireEvent.keyDown(dialog, { key: "Escape" }); }],
  ["X", () => { fireEvent.click(closeButton()); }],
];

describe("022 FR-010 discard flow", () => {
  it.each(PATHS)("022 AC-06 a clean form closes on %s with no confirmation", async (_name, act) => {
    const dialog = await openDialog();
    act(dialog);
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it.each(PATHS)("022 AC-07 a dirty form asks on %s; Seguir editando keeps the values and the focus", async (_name, act) => {
    const dialog = await openDialog();
    const input = await typeName();
    input.focus();
    act(dialog);
    await screen.findByRole("alertdialog", { name: DISCARD_TITLE });
    expect(screen.getByText("Lo que escribiste no se guardará.")).toBeTruthy();
    await waitFor(() => { expect(document.activeElement?.textContent).toBe(KEEP); });
    fireEvent.click(screen.getByText(KEEP, { selector: "button" }));
    await waitFor(() => { expect(screen.queryByRole("alertdialog")).toBeNull(); });
    expect(screen.getByRole("dialog", { name: OPEN })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(NAME).value).toBe(TYPED);
    if (_name === "Escape") await waitFor(() => { expect(document.activeElement).toBe(input); });
  });

  it("022 AC-07 Escape inside the confirmation closes only the confirmation", async () => {
    const dialog = await openDialog();
    await typeName();
    fireEvent.keyDown(dialog, { key: "Escape" });
    const confirm = await screen.findByRole("alertdialog");
    fireEvent.keyDown(confirm, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("alertdialog")).toBeNull(); });
    expect(screen.getByRole("dialog", { name: OPEN })).toBeTruthy();
  });

  it("022 AC-07 Descartar closes both, returns focus to the trigger and reopening shows empty fields", async () => {
    const dialog = await openDialog();
    await typeName();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: DISCARD }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    const trigger = screen.getByText(OPEN, { selector: "button" });
    await waitFor(() => { expect(document.activeElement).toBe(trigger); });
    fireEvent.click(trigger);
    await screen.findByRole("dialog", { name: OPEN });
    expect(screen.getByLabelText<HTMLInputElement>(NAME).value).toBe("");
  });

  it("022 AC-09 while busy Escape and X do nothing", async () => {
    const dialog = await openDialog();
    await typeName();
    fireEvent.click(screen.getByRole("button", { name: BUSY }));
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(closeButton());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: OPEN })).toBeTruthy();
  });
});
