// @vitest-environment jsdom
/*
 * Spec 022 D-10. createMemoryHistory (Vitest) only consults blockers for PUSH/REPLACE and jsdom never shows a
 * beforeunload prompt, so a real Back/Forward or reload cannot happen here: useBlocker is mocked and the browser proof
 * is e2e/form-dialog-history.spec.ts (T055).
 */
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore, type ReactElement } from "react";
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
import { shouldBlockHistory, shouldPromptUnload } from "./use-history-guard";
import { useModalSubmit } from "./use-modal-submit";

interface BlockerOptions {
  readonly enableBeforeUnload: () => boolean;
  readonly isDisabled: boolean;
  readonly isWithResolver: boolean;
}

const IDLE = { status: "idle" } as const;
const blocker = vi.hoisted(() => {
  const state: { resolver: unknown; readonly listeners: Set<() => void>; options: unknown } = { resolver: { status: "idle" }, listeners: new Set(), options: undefined };
  return state;
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useBlocker: (options: unknown): unknown => {
      blocker.options = options;
      return useSyncExternalStore(
        (listener) => {
          blocker.listeners.add(listener);
          return () => { blocker.listeners.delete(listener); };
        },
        () => blocker.resolver,
      );
    },
  };
});

function options(): BlockerOptions {
  const raw = blocker.options as { readonly enableBeforeUnload: () => boolean } & Record<string, unknown>;
  return { enableBeforeUnload: raw.enableBeforeUnload, isDisabled: raw["disabled"] === true, isWithResolver: raw["withResolver"] === true };
}

function block(onProceed: () => void = () => undefined): { readonly proceed: ReturnType<typeof vi.fn>; readonly reset: ReturnType<typeof vi.fn> } {
  const proceed = vi.fn(onProceed);
  const reset = vi.fn();
  act(() => {
    blocker.resolver = { status: "blocked", action: "BACK", proceed, reset };
    for (const listener of blocker.listeners) listener();
  });
  return { proceed, reset };
}

const OPEN = "Nuevo cliente";
const NAME = "Nombre";
const CREATE = "Crear cliente";
const KEEP = "Seguir editando";
const DISCARD = "Descartar";
const TITLE = "¿Descartar los cambios?";
const CREATED = "Cliente creado";
const TYPED = "enaex";
const SAVING = "Guardando…";

interface FieldsProps {
  readonly save: () => Promise<string>;
  readonly onSaved: (id: string) => void;
}

function Fields({ save, onSaved }: FieldsProps): ReactElement {
  const { t } = useTranslation();
  const form = useForm({ defaultValues: { name: "" } });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, save, { onSaved });
  const error = form.formState.errors.root?.message;
  return (
    <ModalForm onSubmit={onSubmit}>
      <FormBody>
        <label htmlFor="name">{NAME}</label>
        <input id="name" {...form.register("name")} />
        {error === undefined ? null : <p role="alert">{t(error)}</p>}
      </FormBody>
      <FormActions>
        <SubmitButton>{CREATE}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

function Harness(props: FieldsProps): ReactElement {
  const dialog = useFormDialog("customer");
  return (
    <ToastHost>
      <button type="button" onClick={(event) => { dialog.open(event.currentTarget); }}>{OPEN}</button>
      <FormDialog dialog={dialog} title={OPEN} size="sm" entity="customer">
        <Fields {...props} />
      </FormDialog>
    </ToastHost>
  );
}

afterEach(() => {
  cleanup();
  blocker.resolver = IDLE;
});

async function openHarness(props: Partial<FieldsProps> = {}): Promise<void> {
  renderWithSession(<Harness save={props.save ?? (() => Promise.resolve("c1"))} onSaved={props.onSaved ?? vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: OPEN }));
  await screen.findByRole("dialog", { name: OPEN });
}

async function typeName(): Promise<void> {
  fireEvent.input(screen.getByLabelText(NAME), { target: { value: TYPED } });
  await waitFor(() => { expect(screen.getByLabelText<HTMLInputElement>(NAME).value).toBe(TYPED); });
}

function deferred(): { readonly promise: Promise<string>; readonly resolve: (id: string) => void; readonly reject: (error: unknown) => void } {
  let resolve: (id: string) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<string>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}

describe("022 D-10 decision functions", () => {
  const ACTIONS = ["BACK", "FORWARD", "GO"] as const;
  const STATES = [
    ["closed", { isOpen: false, isDirty: true, isBusy: true }, false],
    ["clean", { isOpen: true, isDirty: false, isBusy: false }, false],
    ["dirty", { isOpen: true, isDirty: true, isBusy: false }, true],
    ["busy", { isOpen: true, isDirty: false, isBusy: true }, true],
  ] as const;
  for (const action of ACTIONS) {
    it.each(STATES)(`022 D-10 022 AC-07 ${action} with a %s dialog blocks: %s`, (_name, flags, isBlocked) => {
      expect(shouldBlockHistory({ action, ...flags })).toBe(isBlocked);
    });
  }

  it.each(["PUSH", "REPLACE"] as const)("022 D-10 %s is never blocked", (action) => {
    expect(shouldBlockHistory({ action, isOpen: true, isDirty: true, isBusy: true })).toBe(false);
  });

  it.each([
    [{ isOpen: false, isDirty: true, isBusy: true }, false],
    [{ isOpen: true, isDirty: false, isBusy: false }, false],
    [{ isOpen: true, isDirty: true, isBusy: false }, true],
    [{ isOpen: true, isDirty: false, isBusy: true }, true],
    [{ isOpen: true, isDirty: true, isBusy: true }, true],
  ])("022 D-10 reload prompts for %o: %s", (flags, isPrompt) => {
    expect(shouldPromptUnload(flags)).toBe(isPrompt);
  });
});

describe("022 D-10 Back/Forward guard with a held move", () => {
  it("022 D-10 the blocker is disabled while closed and its beforeunload check reads the current state without a re-render", async () => {
    renderWithSession(<Harness save={() => Promise.resolve("c1")} onSaved={vi.fn()} />);
    await screen.findByRole("button", { name: OPEN });
    expect(options().isDisabled).toBe(true);
    expect(options().isWithResolver).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: OPEN }));
    await screen.findByRole("dialog", { name: OPEN });
    const check = options().enableBeforeUnload;
    expect(options().isDisabled).toBe(false);
    expect(check()).toBe(false);
    await typeName();
    expect(check()).toBe(true);
  });

  it("022 D-10 022 AC-07 a dirty dialog asks; Seguir editando resets the move once and keeps the values", async () => {
    await openHarness();
    await typeName();
    const move = block();
    expect(await screen.findByRole("alertdialog", { name: TITLE })).toBeTruthy();
    fireEvent.click(screen.getByText(KEEP, { selector: "button" }));
    await waitFor(() => { expect(screen.queryByRole("alertdialog")).toBeNull(); });
    expect(move.reset).toHaveBeenCalledTimes(1);
    expect(move.proceed).not.toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLInputElement>(NAME).value).toBe(TYPED);
  });

  it("022 D-10 022 AC-07 Escape in the confirmation resets the move", async () => {
    await openHarness();
    await typeName();
    const move = block();
    fireEvent.keyDown(await screen.findByRole("alertdialog"), { key: "Escape" });
    await waitFor(() => { expect(move.reset).toHaveBeenCalledTimes(1); });
    expect(screen.getByRole("dialog", { name: OPEN })).toBeTruthy();
  });

  it("022 D-10 022 AC-07 Descartar proceeds before the dialog closes", async () => {
    await openHarness();
    await typeName();
    let isOpenAtProceed = false;
    const move = block(() => { isOpenAtProceed = document.querySelector("[role='dialog']") !== null; });
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: DISCARD }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(move.proceed).toHaveBeenCalledTimes(1);
    expect(move.reset).not.toHaveBeenCalled();
    expect(isOpenAtProceed).toBe(true);
  });

  it("022 D-10 a newer move replaces the older one: the buttons act on the latest", async () => {
    await openHarness();
    await typeName();
    const first = block();
    const second = block();
    fireEvent.click(await screen.findByText(KEEP, { selector: "button" }));
    await waitFor(() => { expect(second.reset).toHaveBeenCalledTimes(1); });
    expect(first.reset).not.toHaveBeenCalled();
    expect(first.proceed).not.toHaveBeenCalled();
  });
});

describe("022 D-10 Back/Forward while saving waits for the save", () => {
  it("022 D-10 022 AC-09 busy: no confirmation and the move is neither proceeded nor reset while the save is pending", async () => {
    const save = deferred();
    await openHarness({ save: () => save.promise });
    await typeName();
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    await screen.findByRole("button", { name: SAVING });
    const move = block();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(move.proceed).not.toHaveBeenCalled();
    expect(move.reset).not.toHaveBeenCalled();
  });

  it("022 D-10 success with a held move: proceed while the dialog is still open, then close, one toast; onSaved is skipped", async () => {
    const save = deferred();
    const onSaved = vi.fn();
    await openHarness({ save: () => save.promise, onSaved });
    await typeName();
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    await screen.findByRole("button", { name: SAVING });
    const order: string[] = [];
    const move = block(() => { order.push(screen.queryByRole("dialog", { name: OPEN }) === null ? "closed" : "open"); });
    await act(async () => { save.resolve("c1"); await save.promise; });
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(move.proceed).toHaveBeenCalledTimes(1);
    expect(move.reset).not.toHaveBeenCalled();
    expect(order).toEqual(["open"]);
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getAllByText(CREATED)).toHaveLength(1);
  });

  it("022 D-10 022 AC-10 failure with a held move: reset once, never proceed; the dialog stays with the values and the inline error, no toast", async () => {
    const save = deferred();
    await openHarness({ save: () => save.promise });
    await typeName();
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    await screen.findByRole("button", { name: SAVING });
    const move = block();
    await act(async () => { save.reject(new ApiError(422, null)); await save.promise.catch(() => undefined); });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(move.reset).toHaveBeenCalledTimes(1);
    expect(move.proceed).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: OPEN })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(NAME).value).toBe(TYPED);
    expect(screen.queryByText("No se pudo guardar")).toBeNull();
  });

  it("022 D-10 a second move while waiting: only the latest is settled", async () => {
    const save = deferred();
    await openHarness({ save: () => save.promise });
    await typeName();
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    await screen.findByRole("button", { name: SAVING });
    const first = block();
    const second = block();
    await act(async () => { save.resolve("c1"); await save.promise; });
    await waitFor(() => { expect(second.proceed).toHaveBeenCalledTimes(1); });
    expect(first.proceed).not.toHaveBeenCalled();
    expect(first.reset).not.toHaveBeenCalled();
  });

  it("022 D-10 without a held move success still calls onSaved and raises the toast after the close", async () => {
    const onSaved = vi.fn();
    await openHarness({ onSaved });
    await typeName();
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(onSaved).toHaveBeenCalledWith("c1");
    expect(await screen.findAllByText(CREATED)).toHaveLength(1);
  });
});
