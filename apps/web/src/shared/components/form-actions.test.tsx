// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFormDialog, useFormDialogBinding, useFormDialogControls } from "../hooks/use-form-dialog";
import { renderWithSession } from "../testing/render";
import { FormActions, SubmitButton } from "./form-actions";
import { FormBody, ModalForm } from "./form-body";
import { FormDialog } from "./form-dialog";

const SAVE = "Guardar";

afterEach(cleanup);

describe("019 AC-08 form actions row", () => {
  it("020 AC-04 the row keeps 8 px between buttons and 16 px above it", async () => {
    renderWithSession(<FormActions><button type="submit">{SAVE}</button></FormActions>);
    const row = (await screen.findByRole("button", { name: SAVE })).parentElement;
    expect(row?.className).toContain("gap-2");
    expect(row?.className).toContain("mt-4");
  });

  it("019 AC-08 outside a creation section the row has no Cancelar or status of its own", async () => {
    renderWithSession(<FormActions><button type="submit">{SAVE}</button></FormActions>);
    expect(await screen.findByRole("button", { name: SAVE })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("019 AC-08 a form outside a creation section gets Cancelar by passing onCancel", async () => {
    const onCancel = vi.fn();
    renderWithSession(<FormActions onCancel={onCancel}><button type="submit">{SAVE}</button></FormActions>);
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

const OPEN = "Nuevo cliente";
const CREATE = "Crear cliente";
const NAME = "Nombre";
const CANCEL = "Cancelar";
const BUSY = "Ocupar";

function Fields({ onSubmit }: { readonly onSubmit: () => void }): ReactElement {
  const form = useForm({ defaultValues: { name: "" } });
  useFormDialogBinding(form);
  const controls = useFormDialogControls();
  return (
    <ModalForm onSubmit={form.handleSubmit(onSubmit)}>
      <FormBody>
        <label htmlFor="name">{NAME}</label>
        <input id="name" {...form.register("name")} />
        <button type="button" onClick={() => { controls?.setBusy(true); }}>{BUSY}</button>
      </FormBody>
      <FormActions>
        <SubmitButton>{CREATE}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

function Harness({ onSubmit }: { readonly onSubmit: () => void }): ReactElement {
  const dialog = useFormDialog("customer");
  return (
    <>
      <button type="button" onClick={(event) => { dialog.open(event.currentTarget); }}>{OPEN}</button>
      <FormDialog dialog={dialog} title={OPEN} size="sm" entity="customer">
        <Fields onSubmit={onSubmit} />
      </FormDialog>
    </>
  );
}

async function openHarness(onSubmit = vi.fn()): Promise<void> {
  renderWithSession(<Harness onSubmit={onSubmit} />);
  fireEvent.click(await screen.findByRole("button", { name: OPEN }));
  await screen.findByRole("dialog", { name: OPEN });
}

describe("022 FR-006 modal footer", () => {
  it("022 AC-03 the footer is a muted band with Cancelar then the primary action, 8 px apart, both 36 px", async () => {
    await openHarness();
    const create = screen.getByRole("button", { name: CREATE });
    const footer = create.parentElement;
    const buttons = [...(footer?.querySelectorAll("button") ?? [])];
    expect(buttons.map((button) => button.textContent)).toEqual([CANCEL, CREATE]);
    for (const name of ["bg-muted", "justify-end", "gap-2", "px-6", "py-4", "form-dialog-footer"]) expect(footer?.className).toContain(name);
    expect(footer?.className).not.toContain("mt-4");
    for (const button of buttons) expect(button.className).toContain("h-9");
    expect(create.getAttribute("type")).toBe("submit");
    expect(buttons[0]?.getAttribute("type")).toBe("button");
  });

  it("022 AC-06 Cancelar on a clean form closes at once", async () => {
    await openHarness();
    fireEvent.click(screen.getByRole("button", { name: CANCEL }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
  });

  it("022 AC-07 D-3 Cancelar on a dirty form opens the discard confirmation", async () => {
    await openHarness();
    fireEvent.input(screen.getByLabelText(NAME), { target: { value: "enaex" } });
    await waitFor(() => { expect(screen.getByLabelText<HTMLInputElement>(NAME).value).toBe("enaex"); });
    fireEvent.click(screen.getByRole("button", { name: CANCEL }));
    expect(await screen.findByRole("alertdialog", { name: "¿Descartar los cambios?" })).toBeTruthy();
  });

  it("022 AC-09 while busy the submit button is aria-disabled, says Guardando…, stays focusable and does not submit", async () => {
    const onSubmit = vi.fn();
    await openHarness(onSubmit);
    fireEvent.click(screen.getByRole("button", { name: BUSY }));
    const submit = await screen.findByRole("button", { name: "Guardando…" });
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    expect(submit).not.toHaveProperty("disabled", true);
    submit.focus();
    expect(document.activeElement).toBe(submit);
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText(NAME).closest("[aria-busy]")?.getAttribute("aria-busy")).toBe("true");
  });

  it("022 FR-012 a form's own progress text replaces Guardando…", async () => {
    function Pending(): ReactElement {
      const dialog = useFormDialog("k");
      return (
        <>
          <button type="button" onClick={(event) => { dialog.open(event.currentTarget); dialog.setBusy(true); }}>{OPEN}</button>
          <FormDialog dialog={dialog} title={OPEN} size="sm" entity="knowledgeServer">
            <form><FormActions><SubmitButton pendingLabel="Verificando contrato…">{CREATE}</SubmitButton></FormActions></form>
          </FormDialog>
        </>
      );
    }
    renderWithSession(<Pending />);
    fireEvent.click(await screen.findByRole("button", { name: OPEN }));
    expect(await screen.findByRole("button", { name: "Verificando contrato…" })).toBeTruthy();
  });
});
