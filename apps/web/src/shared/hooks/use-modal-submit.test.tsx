// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/http";
import { FormActions, SubmitButton } from "../components/form-actions";
import { FormBody, ModalForm } from "../components/form-body";
import { FormDialog } from "../components/form-dialog";
import { ToastHost } from "../components/toast";
import { renderWithSession } from "../testing/render";
import { useFormDialog, useFormDialogBinding } from "./use-form-dialog";
import { isCtrlEnter, useModalSubmit } from "./use-modal-submit";

const OPEN = "Nuevo secreto";
const SAVE = "Guardar secreto";
const VALUE = "Valor";
const CREATED = "Secreto creado";
const FAILED = "No se pudo guardar";
const RAW = "s3cr3t";

interface Values { readonly value: string }

interface FormProps {
  readonly save: (values: Values) => Promise<string>;
  readonly onSaved?: (result: string) => void;
}

function SecretFields({ save, onSaved }: FormProps): ReactElement {
  const { t } = useTranslation();
  const form = useForm<Values>({ defaultValues: { value: "" } });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, save, { defaults: { value: "" }, onSaved });
  const error = form.formState.errors.root?.message;
  return (
    <ModalForm onSubmit={onSubmit}>
      <FormBody>
        <label htmlFor="value">{VALUE}</label>
        <input id="value" type="password" {...form.register("value")} />
        {error === undefined ? null : <p role="alert">{t(error)}</p>}
      </FormBody>
      <FormActions>
        <SubmitButton>{SAVE}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

function Harness(props: FormProps): ReactElement {
  const dialog = useFormDialog("secret");
  return (
    <ToastHost>
      <button type="button" onClick={(event) => { dialog.open(event.currentTarget); }}>{OPEN}</button>
      <FormDialog dialog={dialog} title={OPEN} size="sm" entity="secret">
        <SecretFields {...props} />
      </FormDialog>
    </ToastHost>
  );
}

afterEach(cleanup);

async function openAndType(props: FormProps): Promise<void> {
  renderWithSession(<Harness {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: OPEN }));
  await screen.findByRole("dialog", { name: OPEN });
  fireEvent.input(screen.getByLabelText(VALUE), { target: { value: RAW } });
  await waitFor(() => { expect(screen.getByLabelText<HTMLInputElement>(VALUE).value).toBe(RAW); });
}

describe("022 FR-011 useModalSubmit", () => {
  it("022 AC-16 success closes after the promise resolves, clears the secret and raises one toast after the close", async () => {
    let finish: (id: string) => void = () => undefined;
    const save = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
    const onSaved = vi.fn();
    await openAndType({ save, onSaved });
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(1); });
    expect(screen.getByRole("dialog", { name: OPEN })).toBeTruthy();
    expect(screen.queryByText(CREATED)).toBeNull();
    finish("s1");
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(await screen.findAllByText(CREATED)).toHaveLength(1);
    expect(onSaved).toHaveBeenCalledWith("s1");
    expect(document.body.innerHTML).not.toContain(RAW);
  });

  it("022 AC-09 a second click or Enter while pending sends a single request", async () => {
    let finish: (id: string) => void = () => undefined;
    const save = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
    await openAndType({ save });
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    const pending = await screen.findByRole("button", { name: "Guardando…" });
    fireEvent.click(pending);
    fireEvent.submit(pending.closest("form") ?? pending);
    expect(save).toHaveBeenCalledTimes(1);
    finish("s1");
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it.each([
    [422, "Revisa los datos ingresados."],
    [409, null],
    [500, "Ocurrió un problema en el servidor. Intenta de nuevo."],
  ])("021 AC-16 022 AC-10 a %s keeps the dialog open with the values and shows the error inline, with no failure toast (DV-4)", async (status, text) => {
    const save = vi.fn(() => Promise.reject(new ApiError(status, null)));
    await openAndType({ save });
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    const alert = await screen.findByRole("alert");
    if (text !== null) expect(alert.textContent).toBe(text);
    expect(alert.textContent).not.toBe("");
    expect(screen.getByRole("dialog", { name: OPEN })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(VALUE).value).toBe(RAW);
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(screen.getByRole("button", { name: SAVE }).getAttribute("aria-disabled")).toBeNull();
  });
});

describe("022 FR-011 Ctrl/Cmd+Enter", () => {
  it.each([
    [{ key: "Enter", ctrlKey: true, metaKey: false }, true],
    [{ key: "Enter", ctrlKey: false, metaKey: true }, true],
    [{ key: "Enter", ctrlKey: false, metaKey: false }, false],
    [{ key: "a", ctrlKey: true, metaKey: false }, false],
  ])("022 AC-08 %o submits: %s", (event, isExpected) => {
    expect(isCtrlEnter(event)).toBe(isExpected);
  });
});
